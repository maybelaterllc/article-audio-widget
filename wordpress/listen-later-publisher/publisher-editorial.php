<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;

function initialize_narration_settings() {
    // Existing settings identify upgrades, including disconnected installations.
    $fresh = get_option('ll_publisher_default_enabled', null) === null
        && get_option(PROVIDER_OPTION, null) === null
        && !get_option('ll_publisher_service_url', '') && !get_option(CREDENTIAL_OPTION, '')
        && !get_option('ll_publisher_site_id', '') && !get_option('ll_publisher_pair_bound', []);
    add_option('ll_publisher_default_enabled', $fresh ? '1' : '0', '', false);
    if ($fresh) add_option('ll_publisher_drop_in', '1', '', false);
}
function narration_mode($id) {
    $value = get_post_meta($id, '_ll_publisher_enabled', true);
    return $value === '1' ? 'on' : ($value === '0' ? 'off' : 'inherit');
}
function narration_enabled($id) {
    $mode = narration_mode($id);
    return $mode === 'on' || ($mode === 'inherit' && get_option('ll_publisher_default_enabled', '0') === '1');
}
function set_narration_mode($id, $mode) {
    if (!in_array($mode, ['inherit','on','off'], true)) return false;
    if ($mode === 'inherit') delete_post_meta($id, '_ll_publisher_enabled');
    else update_post_meta($id, '_ll_publisher_enabled', $mode === 'on' ? '1' : '0');
    return true;
}
function narration_select($id, $name = 'll_publisher_mode') {
    $default = get_option('ll_publisher_default_enabled', '0') === '1' ? 'On' : 'Off';
    $html = '<label>Narration for this article <select name="'.esc_attr($name).'">';
    foreach (['inherit'=>'Use site default ('.$default.')','on'=>'On','off'=>'Off'] as $value=>$label) $html .= '<option value="'.$value.'" '.selected(narration_mode($id),$value,false).'>'.esc_html($label).'</option>';
    return $html.'</select></label>';
}
function editorial_error($code = 'service_unavailable') {
    $errors = [
        'forbidden'=>[403,'Sign in with permission to edit this article and reload the editor.'],
        'configuration'=>[503,'Connect this website with editorial access in your Listen Later Publisher account.'],
        'article_too_long'=>[409,'This article exceeds the configured narration character limit. Contact the publisher administrator before trying again.'],
        'article_unavailable'=>[403,'Publish a public article and enable its narration to use these controls.'],
        'unsupported_content'=>[422,'This article contains an unsupported block. Edit it before requesting narration.'],
        'unsupported_shortcode'=>[422,'This article contains a shortcode that cannot be narrated. Edit it before requesting narration.'],
        'invalid_content'=>[422,'This article has invalid content. Edit it before requesting narration.'],
        'empty_content'=>[422,'This article has no supported text to narrate.'],
        'invalid_metadata'=>[422,'This article needs a valid title and public URL before narration.'],
        'invalid_request'=>[422,'Reload the editor and review this article again.'],
        'source_changed'=>[409,'The article changed. Review it again before confirming.'],
        'request_key_conflict'=>[409,'This request belongs to a different preview. Review the article again.'],
        'allowance_exhausted'=>[429,'There is not enough publisher allowance for this narration.'],
        'allowance_unconfigured'=>[503,'Publisher allowance is not configured.'],
        'attempt_limit'=>[429,'This recording has reached its retry limit.'],
        'generation_pending'=>[409,'A recording is already being prepared. Refresh its status.'],
        'recording_not_retryable'=>[409,'This recording cannot be retried.'],
        'bucket_unavailable'=>[503,'Publisher audio storage is unavailable.'],
        'service_unavailable'=>[503,'The narration service could not confirm this request.'],
    ];
    if (!is_string($code) || !isset($errors[$code])) $code = 'service_unavailable';
    return new \WP_Error($code,$errors[$code][1],['status'=>$errors[$code][0]]);
}
function editorial_credential() {
    if (!protocol_two() || !configured()) return null;
    $bound = get_option(PAIR_BOUND, []);
    if ($bound) {
        $key = get_option(EDITORIAL_CREDENTIAL_OPTION, '');
        if (!pairing_configured() || service_url() !== LL_PUBLISHER_CONNECTION_ORIGIN
            || ($bound['home_url'] ?? '') !== untrailingslashit(home_url()) || ($bound['site_id'] ?? '') !== site_id()
            || ($bound['installation_id'] ?? '') !== get_option('ll_publisher_installation_id','')
            || ($bound['editorial_ready'] ?? null) !== true || !is_int($bound['credential_generation'] ?? null) || $bound['credential_generation'] < 1
            || !pairing_valid_token($key) || !pairing_valid_token(site_credential()) || $key === site_credential()) return null;
        return $key;
    }
    // Only the explicitly configured legacy protocol-2 operator pilot may use a constant.
    if (!pairing_configured() && defined('LL_PUBLISHER_PROTOCOL') && LL_PUBLISHER_PROTOCOL === 2
        && defined('LL_PUBLISHER_ADMIN_CREDENTIAL') && valid_credential(LL_PUBLISHER_ADMIN_CREDENTIAL)
        && LL_PUBLISHER_ADMIN_CREDENTIAL !== site_credential()) return LL_PUBLISHER_ADMIN_CREDENTIAL;
    return null;
}
function editorial_identity($request) {
    $url = $request->get_url_params();$id = $url['id'] ?? null;
    if (!is_string($id) || !preg_match('/\A[1-9][0-9]*\z/',$id) || (string)(int)$id !== $id) return null;
    return (int)$id;
}
function editorial_permission($request) {
    $id = editorial_identity($request);
    if (!$id || !current_user_can('edit_post',$id) || !wp_verify_nonce((string)$request->get_header('x-wp-nonce'),'wp_rest')) return editorial_error('forbidden');
    if (!eligible(get_post($id))) return editorial_error('article_unavailable');
    if (editorial_credential() === null) return editorial_error('configuration');
    return true;
}
function editorial_uuid($value) { return is_string($value) && preg_match('/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/',$value); }
function editorial_source($source,$id) {
    return is_array($source) && ($source['post_id'] ?? null) === $id
        && is_int($source['source_epoch'] ?? null) && $source['source_epoch'] >= 0
        && is_int($source['source_sequence'] ?? null) && $source['source_sequence'] >= 0
        && is_string($source['source_digest'] ?? null) && preg_match('/\A[0-9a-f]{64}\z/',$source['source_digest']);
}
function editorial_recording($recording) {
    if ($recording === null) return null;
    if (!is_array($recording) || !editorial_uuid($recording['id'] ?? null) || !editorial_uuid($recording['revision_id'] ?? null)
        || !in_array($recording['state'] ?? '',['pending','ready','failed','removed'],true) || !is_bool($recording['can_retry'] ?? null)) return false;
    foreach (['input_digest','revision_digest'] as $key) if (!is_string($recording[$key] ?? null) || !preg_match('/\A[0-9a-f]{64}\z/',$recording[$key])) return false;
    foreach (['character_count','source_epoch','source_sequence'] as $key) if (!is_int($recording[$key] ?? null) || $recording[$key]<0) return false;
    if (!array_key_exists('duration_ms',$recording) || ($recording['duration_ms'] !== null && (!is_int($recording['duration_ms']) || $recording['duration_ms']<=0))) return false;
    if (!array_key_exists('retry_reason',$recording) || ($recording['retry_reason'] !== null && !in_array($recording['retry_reason'],['recording_not_retryable','bucket_unavailable','generation_pending','attempt_limit','retry_not_authorized','unsettled_failure','allowance_unconfigured','allowance_exhausted'],true))) return false;
    return array_intersect_key($recording,array_flip(['id','state','revision_id','revision_digest','input_digest','source_epoch','source_sequence','character_count','duration_ms','can_retry','retry_reason']));
}
function editorial_view($data,$id,$operation,$body) {
    if (!is_array($data) || !editorial_source($data['source'] ?? null,$id) || !is_int($data['source']['character_count'] ?? null) || $data['source']['character_count']<1
        || !is_bool($data['can_regenerate'] ?? null) || !is_bool($data['can_retry'] ?? null) || !array_key_exists('reason',$data)
        || ($data['reason']!==null && !in_array($data['reason'],['allowance_unconfigured','bucket_unavailable','generation_pending','allowance_exhausted'],true))) return editorial_error();
    $result = ['source'=>array_intersect_key($data['source'],array_flip(['post_id','source_epoch','source_sequence','source_digest','character_count']))];
    foreach (['current','pending','latest'] as $key) {
        if (!array_key_exists($key,$data) || ($result[$key]=editorial_recording($data[$key])) === false) return editorial_error();
    }
    if (!array_key_exists('allowance',$data)) return editorial_error();
    $a=$data['allowance'];
    if ($a !== null) {
        if (!is_array($a) || !editorial_uuid($a['period_id'] ?? null) || ($a['meter'] ?? '')!=='unicode_codepoints_v1') return editorial_error();
        foreach (['starts_at','ends_at'] as $key) if (!is_string($a[$key] ?? null) || strlen($a[$key])>40 || strtotime($a[$key])===false) return editorial_error();
        foreach (['limit','used','reserved','remaining'] as $key) if (!is_int($a[$key] ?? null) || $a[$key]<0) return editorial_error();
        if ($a['remaining']!==$a['limit']-$a['used']-$a['reserved']) return editorial_error();
        $a=array_intersect_key($a,array_flip(['period_id','starts_at','ends_at','meter','limit','used','reserved','remaining']));
    }
    $result += ['allowance'=>$a,'can_regenerate'=>$data['can_regenerate'],'can_retry'=>$data['can_retry'],'reason'=>$data['reason']];
    if (isset($body['recording_id'])) {
        $target=editorial_recording($data['retry_target'] ?? false);
        if (!$target || $target['id']!==$body['recording_id']) return editorial_error();
        $result['retry_target']=$target;
    }
    if ($operation!=='status') {
        if (!editorial_uuid($data['recording_id'] ?? null) || ($operation==='retry' && $data['recording_id']!==$body['recording_id'])) return editorial_error();
        $result['recording_id']=$data['recording_id'];
    }
    return $result;
}
function editorial_proxy($request) {
    $permission=editorial_permission($request);if(is_wp_error($permission))return $permission;
    $id=editorial_identity($request);$params=$request->get_url_params();$operation=$params['operation'] ?? '';
    if (!in_array($operation,['status','regenerate','retry'],true) || $request->get_method()!=='POST' || $request->get_query_params()) return editorial_error('invalid_request');
    $body=$request->get_json_params();$fields=['post_id'];
    if ($operation!=='status')$fields=array_merge($fields,['source_epoch','source_sequence','source_digest','request_key']);
    if ($operation==='retry' || ($operation==='status' && isset($body['recording_id'])))$fields[]='recording_id';
    if (!is_array($body) || count($body)!==count($fields) || array_diff(array_keys($body),$fields) || ($body['post_id'] ?? null)!==$id) return editorial_error('invalid_request');
    if (isset($body['recording_id']) && !editorial_uuid($body['recording_id'])) return editorial_error('invalid_request');
    if ($operation!=='status' && (!editorial_source($body,$id) || !editorial_uuid($body['request_key']))) return editorial_error('invalid_request');
    $snapshot=source_snapshot($id);if(is_wp_error($snapshot))return editorial_error($snapshot->get_error_code());
    if ($operation!=='status' && ($body['source_epoch']!==$snapshot['source_epoch'] || $body['source_sequence']!==$snapshot['source_sequence'] || $body['source_digest']!==$snapshot['source']['source_digest'])) return editorial_error('source_changed');
    $headers=service_headers();$headers['X-LL-Admin-Authorization']='Bearer '.editorial_credential();
    $response=wp_remote_post(service_url().'/publisher-editorial/'.$operation,['headers'=>$headers,'body'=>wp_json_encode($body),'timeout'=>15,'redirection'=>0,'limit_response_size'=>16384]);
    if(is_wp_error($response))return editorial_error();
    $raw=wp_remote_retrieve_body($response);$data=json_decode($raw,true);
    if(strlen($raw)>16384 || !is_array($data))return editorial_error();
    if((int)wp_remote_retrieve_response_code($response)!==200)return editorial_error($data['code'] ?? 'service_unavailable');
    $view=editorial_view($data,$id,$operation,$body);if(is_wp_error($view))return $view;
    if($view['source']['source_epoch']!==$snapshot['source_epoch'] || $view['source']['source_sequence']!==$snapshot['source_sequence'] || $view['source']['source_digest']!==$snapshot['source']['source_digest'])return editorial_error($operation==='status'?'source_changed':'service_unavailable');
    return new \WP_REST_Response($view,200,['Cache-Control'=>'no-store']);
}
add_action('rest_api_init',function(){register_rest_route(REST_NAMESPACE,'/posts/(?P<id>\d+)/editorial/(?P<operation>status|regenerate|retry)',['methods'=>'POST','permission_callback'=>__NAMESPACE__.'\\editorial_permission','callback'=>__NAMESPACE__.'\\editorial_proxy']);});
function editorial_panel($post) {
    if (!current_user_can('edit_post',$post->ID)) return;
    wp_nonce_field('ll_publisher_post_save','ll_publisher_post_nonce');
    echo narration_select($post->ID).'<p>Save the post to apply this setting. Narration uses the saved public article.</p>';
    if (using_custom_provider() || using_drop_in()) return;
    if (!eligible($post)) {echo '<p>Publish a public article and enable its narration to use these controls.</p>';return;}
    if (editorial_credential()===null) {echo '<p>Connect this website with editorial access in your Listen Later Publisher account.</p>';return;}
    echo '<div data-ll-editorial data-endpoint="'.esc_url(rest_url(REST_NAMESPACE.'/posts/'.$post->ID.'/editorial/')).'" data-post-id="'.(int)$post->ID.'" data-user="'.(int)get_current_user_id().'" data-nonce="'.esc_attr(wp_create_nonce('wp_rest')).'"><p>Loading narration status…</p><noscript>Enable JavaScript to review narration.</noscript></div>';
    echo '<p><a target="_blank" rel="noopener" href="'.esc_url(get_permalink($post)).'">View article and player</a></p>';
}
add_action('admin_enqueue_scripts',function($hook){
    if (in_array($hook,['post.php','post-new.php'],true) && get_post_type()==='post') {
        wp_enqueue_style('ll-publisher-admin',plugins_url('publisher-admin.css',__FILE__),[],VERSION);
        if (using_custom_provider() || using_drop_in()) return;
        wp_enqueue_script('ll-publisher-editorial',plugins_url('publisher-editorial.js',__FILE__),[],VERSION,true);
    }
});
