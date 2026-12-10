<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;

// Operator-only opt-in until site onboarding is implemented. Protocol 1 remains default.
function protocol_two() {
    if (using_custom_provider()) return false;
    if (get_option('ll_publisher_pair_bound', [])) return true;
    return defined('LL_PUBLISHER_PROTOCOL') && LL_PUBLISHER_PROTOCOL === 2;
}
function source_epoch() {
    $bound = get_option('ll_publisher_pair_bound', []);
    if ($bound) return ($bound['home_url'] ?? '') === untrailingslashit(home_url()) ? ($bound['connection_epoch'] ?? null) : null;
    return defined('LL_PUBLISHER_SOURCE_EPOCH') ? LL_PUBLISHER_SOURCE_EPOCH : null;
}
function source_digest($source) {
    $fields = ['publisher-source-v1'];
    foreach (['cms_id','visibility','title','text','article_url','extraction_policy','author','publication_name','source_published_at'] as $name) {
        $fields[] = $source[$name] ?? null;
    }
    $encoded = '';
    foreach ($fields as $field) {
        $encoded .= $field === null ? pack('N', 0xffffffff) : pack('N', strlen($field)) . $field;
    }
    return hash('sha256', $encoded);
}
function protocol_request($operation, $payload) {
    if (!protocol_two() || !transport_configured()) return new \WP_Error('configuration', 'Protocol 2 is not configured.', ['status'=>503]);
    $headers = service_headers();
    $response = wp_remote_post(service_url() . '/publisher-site/' . $operation, [
        'headers'=>$headers, 'body'=>wp_json_encode($payload), 'timeout'=>15, 'redirection'=>0, 'limit_response_size'=>16384,
    ]);
    if (is_wp_error($response)) return new \WP_Error('service_unavailable', 'The narration service could not be reached.', ['status'=>503]);
    $raw = wp_remote_retrieve_body($response);
    $body = json_decode($raw, true);
    if (strlen($raw)>16384 || !is_array($body)) return new \WP_Error('service_response', 'Invalid narration response.', ['status'=>503]);
    return ['code'=>(int)wp_remote_retrieve_response_code($response), 'data'=>$body];
}
function negotiate_protocol() {
    if (!is_int(source_epoch()) || source_epoch()<0) return new \WP_Error('configuration', 'Source epoch is not configured.', ['status'=>503]);
    $result = protocol_request('protocol', (object)[]);
    if (is_wp_error($result)) return $result;
    if ($result['code']!==200 || ($result['data']['protocol']??null)!==2 || ($result['data']['source_epoch']??null)!==source_epoch()) return new \WP_Error('protocol_mismatch', 'The narration connection must be resynchronized.', ['status'=>503]);
    return true;
}
function source_snapshot($id) {
    $epoch = source_epoch();
    if (!protocol_two() || !is_int($epoch) || $epoch < 0) return new \WP_Error('configuration', 'Snapshot protocol is not configured.', ['status'=>503]);
    // Atomic option insertion serializes snapshot allocation. Contention is retryable;
    // a crashed holder fails closed until an operator clears the named option.
    $lock = 'll_publisher_snapshot_lock_' . (int)$id;
    if (!add_option($lock, 'held', '', false)) return new \WP_Error('snapshot_busy', 'Article synchronization is busy. Try again.', ['status'=>503]);
    try {
        clean_post_cache($id);
        $post = get_post($id);
        $visibility = source_visibility($post);
        // Withdrawals must not inspect or transmit protected/unsupported body or metadata.
        $source = ['cms_id'=>(string)$id, 'visibility'=>$visibility];
        if ($visibility === 'public') {
            $content = extract_content($post);
            if (is_wp_error($content)) return $content;
            $metadata = source_metadata($post);
            if (is_wp_error($metadata)) return $metadata;
            $source += ['text'=>$content['text'], 'extraction_policy'=>$content['policy']] + $metadata;
        }
        // Hooks used by metadata adapters can change the post/connection. Never stamp an
        // old extraction with a new epoch or allocate a sequence for a mixed snapshot.
        clean_post_cache($id);
        $fresh = get_post($id);
        if (source_epoch() !== $epoch || source_visibility($fresh) !== $visibility || (array)$fresh !== (array)$post)
            return new \WP_Error('source_changed', 'Article changed. Try again.', ['status'=>503]);
        $source['source_digest']=source_digest($source);
        $option = 'll_publisher_snapshot_' . (int)$id;
        $prior = get_option($option, []);
        $sequence = ($prior['epoch']??-1)===$epoch ? (int)($prior['sequence']??0) : 0;
        if (($prior['digest']??null)!==$source['source_digest'] || ($prior['epoch']??-1)!==$epoch) $sequence++;
        if ($sequence<1 || $sequence>=PHP_INT_MAX) return new \WP_Error('snapshot_sequence', 'Resynchronize this article.', ['status'=>503]);
        update_option($option, ['epoch'=>$epoch,'sequence'=>$sequence,'digest'=>$source['source_digest']], false);
        return ['protocol'=>2,'source_epoch'=>$epoch,'source_sequence'=>$sequence,'source'=>$source];
    } finally { delete_option($lock); }
}
function protocol_proxy($post, $operation, $request = null) {
    if (in_array($operation,['regenerate','retry'],true)) return new \WP_Error('invalid_request','Use the editorial preview and confirmation controls.',['status'=>422]);
    $negotiated = negotiate_protocol();
    if (is_wp_error($negotiated)) return $negotiated;
    $snapshot = source_snapshot($post->ID);
    if (is_wp_error($snapshot)) return $snapshot;
    $payload = ['post_id'=>$post->ID,'source_epoch'=>$snapshot['source_epoch'],'source_sequence'=>$snapshot['source_sequence'],'source_digest'=>$snapshot['source']['source_digest']];
    return protocol_request($operation, $payload);
}
add_action('rest_api_init', function () {
    register_rest_route(REST_NAMESPACE, '/posts/(?P<id>\d+)/snapshot', [
        'methods'=>'GET', 'permission_callback'=>__NAMESPACE__.'\\connection_permission',
        'callback'=>function($request) { $result=source_snapshot((int)$request['id']); return is_wp_error($result)?$result:new \WP_REST_Response($result,200,['Cache-Control'=>'no-store']); },
    ]);

});
