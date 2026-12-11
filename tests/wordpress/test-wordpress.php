<?php
require_once '/wordpress/wp-load.php';

$checks = 0;
function llp_check($condition, $message) {
    global $checks;
    if (!$condition) {
        throw new RuntimeException('FAILED: ' . $message);
    }
    $checks++;
}
function llp_error($value, $message) {
    llp_check(is_wp_error($value), $message);
}
function llp_response($code, $data) {
    return [
        'headers' => [],
        'body' => wp_json_encode($data),
        'response' => ['code' => $code, 'message' => $code === 200 ? 'OK' : 'Fixture error'],
        'cookies' => [],
    ];
}
function llp_render($id) {
    global $wp_query, $wp_the_query;
    $old_query = $wp_query;
    $old_main = $wp_the_query;
    $wp_query = $wp_the_query = new WP_Query(['p' => $id, 'post_type' => 'post']);
    $html = '';
    while (have_posts()) {
        the_post();
        $html = apply_filters('the_content', get_the_content());
    }
    $wp_query = $old_query;
    $wp_the_query = $old_main;
    wp_reset_postdata();
    return $html;
}
function llp_request($method, $operation, $id) {
    $request = new WP_REST_Request($method, '/listenlater-publisher/v1/posts/' . $id . '/' . $operation);
    $request->set_param('id', $id);
    return $request;
}

$id = (int) get_option('ll_test_post');
$post = get_post($id);
$site_url = untrailingslashit(home_url());
$service_url = 'http://127.0.0.1:8877';
$site_id = 'publisher-staging';
$credential = str_repeat('a', 48);

// Fresh activation has automatic public playback and no account credentials.
llp_check(!ListenLaterPublisher\transport_configured(), 'fresh install has no transport credentials');
$automatic = !(defined('LL_PUBLISHER_CONNECTION_ORIGIN') && LL_PUBLISHER_CONNECTION_ORIGIN === '');
llp_check(ListenLaterPublisher\configured() === $automatic, 'fresh install respects the configured automatic service');
llp_check(ListenLaterPublisher\eligible($post) === $automatic, 'fresh public post inherits narration on when service is configured');
llp_check((strpos(llp_render($id), 'data-listenlater-drop-in=') !== false) === $automatic, 'fresh post renders only its configured automatic player');
// Continue the legacy manual-connection regression with its saved default.
update_option('ll_publisher_default_enabled', '0');
delete_option('ll_publisher_drop_in');

wp_set_current_user(0);
$admin_nonce = wp_create_nonce('ll_publisher_settings');
llp_error(ListenLaterPublisher\publisher_action([
    '_wpnonce' => $admin_nonce,
    'operation' => 'save_connection',
    'service_url' => $service_url,
    'site_id' => $site_id,
    'site_credential' => $credential,
]), 'anonymous user cannot save connection settings');
wp_set_current_user(1);
llp_error(ListenLaterPublisher\publisher_action([
    '_wpnonce' => 'invalid',
    'operation' => 'save_connection',
    'service_url' => $service_url,
    'site_id' => $site_id,
    'site_credential' => $credential,
]), 'bad settings nonce is rejected');
$admin_nonce = wp_create_nonce('ll_publisher_settings');

$invalid_origins = [
    'javascript:alert(1)',
    'http://publisher.example',
    'http://localhost:8877',
    'https://user:pass@publisher.example',
    'https://publisher.example/path',
    'https://publisher.example?query=1',
    'https://publisher.example/#fragment',
];
foreach ($invalid_origins as $invalid_origin) {
    llp_error(ListenLaterPublisher\publisher_action([
        '_wpnonce' => $admin_nonce,
        'operation' => 'save_connection',
        'service_url' => $invalid_origin,
        'site_id' => $site_id,
        'site_credential' => $credential,
    ]), 'invalid or malicious service origin is rejected: ' . $invalid_origin);
}
llp_error(ListenLaterPublisher\publisher_action([
    '_wpnonce' => $admin_nonce,
    'operation' => 'save_connection',
    'service_url' => $service_url,
    'site_id' => 'Publisher Bad',
    'site_credential' => $credential,
]), 'site ID must be a lowercase slug');
llp_error(ListenLaterPublisher\publisher_action([
    '_wpnonce' => $admin_nonce,
    'operation' => 'save_connection',
    'service_url' => $service_url,
    'site_id' => $site_id,
    'site_credential' => 'short',
]), 'short credential is rejected when no credential is saved');

llp_check(ListenLaterPublisher\publisher_action([
    '_wpnonce' => $admin_nonce,
    'operation' => 'save_connection',
    'service_url' => $service_url . '/',
    'site_id' => $site_id,
    'site_credential' => $credential,
]) === true, 'admin saves a loopback test connection');
llp_check(get_option('ll_publisher_service_url') === $service_url, 'service URL is canonicalized without trailing slash');
llp_check(get_option('ll_publisher_site_id') === $site_id, 'site ID is saved');
llp_check(get_option('ll_publisher_site_credential') === $credential, 'credential is saved server-side');
llp_check(ListenLaterPublisher\transport_configured(), 'saved transport settings are valid');
global $wpdb;
$autoload = $wpdb->get_var($wpdb->prepare("SELECT autoload FROM {$wpdb->options} WHERE option_name = %s", 'll_publisher_site_credential'));
llp_check(!in_array($autoload, ['yes', 'on', 'auto', 'auto-on'], true), 'credential option does not autoload');

// The service can prove this site after credentials are saved, before connected is true.
$proof = new WP_REST_Request('GET', '/listenlater-publisher/v1/connection-proof');
$proof_result = rest_do_request($proof);
llp_check($proof_result->get_status() === 403, 'connection proof rejects an unauthenticated caller');
$proof->set_header('authorization', 'Bearer ' . $credential);
$proof_result = rest_do_request($proof);
llp_check($proof_result->get_status() === 200, 'connection proof authenticates before local connection');
llp_check($proof_result->get_data() === ['protocol'=>1, 'site_url'=>$site_url, 'site_name'=>get_bloginfo('name')], 'connection proof has the exact protocol payload');

// A blank credential preserves the existing key.
llp_check(ListenLaterPublisher\publisher_action([
    '_wpnonce' => $admin_nonce,
    'operation' => 'save_connection',
    'service_url' => $service_url,
    'site_id' => $site_id,
    'site_credential' => '',
]) === true, 'blank credential is accepted when a key exists');
llp_check(get_option('ll_publisher_site_credential') === $credential, 'blank credential preserves existing key');

$captured = null;
$connect_transport = function ($pre, $args, $url) use (&$captured, $site_url) {
    $captured = [$args, $url];
    return llp_response(200, ['connected'=>true, 'site_url'=>$site_url]);
};
add_filter('pre_http_request', $connect_transport, 10, 3);
llp_check(ListenLaterPublisher\publisher_action(['_wpnonce'=>$admin_nonce, 'operation'=>'connect']) === true, 'verified connect succeeds');
llp_check(ListenLaterPublisher\configured(), 'verified connect persists local connected state');
llp_check($captured[1] === $service_url . '/connect', 'connect uses configured service endpoint');
llp_check($captured[0]['headers']['Authorization'] === 'Bearer ' . $credential, 'connect authenticates server-side');
llp_check($captured[0]['headers']['X-LL-Site'] === $site_id, 'connect sends registered site ID');
llp_check($captured[0]['timeout'] === 15 && $captured[0]['redirection'] === 0 && $captured[0]['limit_response_size'] === 16384, 'connect request is bounded and cannot redirect');
llp_check(json_decode($captured[0]['body'], true) === ['site_url'=>$site_url], 'connect sends canonical site URL only');
remove_filter('pre_http_request', $connect_transport, 10);

// A cloned database cannot carry a verified connection to another WordPress home.
$changed_home = function () { return 'https://different-site.example'; };
add_filter('home_url', $changed_home);
llp_check(!ListenLaterPublisher\configured(), 'connection is invalid when WordPress home changes');
remove_filter('home_url', $changed_home);
llp_check(ListenLaterPublisher\configured(), 'original home retains its verified connection');
foreach (['a', str_repeat('a',64), 'INVALID', 'bad_slug'] as $bad_id) {
    llp_check(!ListenLaterPublisher\valid_site_id($bad_id), 'invalid site ID contract rejected');
}
foreach ([str_repeat('a',31),str_repeat('a',129),str_repeat('a',40) . "\nheader"] as $bad_key) {
    llp_check(!ListenLaterPublisher\valid_credential($bad_key), 'invalid credential contract rejected');
}
llp_check(ListenLaterPublisher\valid_site_id('gitora-local-staging'), 'valid registered site ID accepted');
llp_check(ListenLaterPublisher\valid_credential(str_repeat('a',128)), 'bounded site credential accepted');

// Re-saving identical values preserves connection; changed values invalidate it.
llp_check(ListenLaterPublisher\publisher_action([
    '_wpnonce'=>$admin_nonce, 'operation'=>'save_connection', 'service_url'=>$service_url,
    'site_id'=>$site_id, 'site_credential'=>'',
]) === true && ListenLaterPublisher\configured(), 'unchanged connection settings preserve verification');
$credential2 = str_repeat('b', 48);
llp_check(ListenLaterPublisher\publisher_action([
    '_wpnonce'=>$admin_nonce, 'operation'=>'save_connection', 'service_url'=>$service_url,
    'site_id'=>$site_id, 'site_credential'=>$credential2,
]) === true && !ListenLaterPublisher\configured(), 'changed credential invalidates old connected flag');
llp_check(get_option('ll_publisher_site_credential') === $credential2, 'changed credential is saved');
$credential = $credential2;
update_option('ll_publisher_connected', '1', false);
update_option('ll_publisher_connected_site', $site_url, false);

// Editor opt-in requires edit capability and a dedicated post nonce.
delete_post_meta($id, '_ll_publisher_enabled');
wp_set_current_user(0);
$_POST = ['ll_publisher_post_nonce'=>wp_create_nonce('ll_publisher_post_save'), 'll_publisher_enabled'=>'1'];
ListenLaterPublisher\save_post($id);
llp_check(get_post_meta($id, '_ll_publisher_enabled', true) === '', 'anonymous caller cannot opt in an article');
wp_set_current_user(1);
$_POST = ['ll_publisher_post_nonce'=>'invalid', 'll_publisher_enabled'=>'1'];
ListenLaterPublisher\save_post($id);
llp_check(get_post_meta($id, '_ll_publisher_enabled', true) === '', 'bad editor nonce cannot opt in an article');
$_POST = ['ll_publisher_post_nonce'=>wp_create_nonce('ll_publisher_post_save'), 'll_publisher_enabled'=>'1'];
ListenLaterPublisher\save_post($id);
llp_check(get_post_meta($id, '_ll_publisher_enabled', true) === '1', 'authorized editor explicitly opts in article');
llp_check(ListenLaterPublisher\eligible(get_post($id)), 'connected public opted-in post is eligible');
$_POST = [];
ListenLaterPublisher\save_post($id);
llp_check(get_post_meta($id, '_ll_publisher_enabled', true) === '1', 'unrelated save preserves explicit opt-in');

// Extraction retains safe prose and inline code while failing closed on ambiguous content.
llp_check(ListenLaterPublisher\article_text($post) === get_option('ll_test_expected'), 'Gutenberg fixture extraction matches expected narration');
$classic = clone $post;
$classic->post_title = 'A &amp; B';
$classic->post_content = '<p>Use <code>API_GITORA</code> with <code>[your domain]/api</code>.</p><pre><code>secret(); [example]</code></pre><p>Continue.</p>';
llp_check(ListenLaterPublisher\article_text($classic) === "A & B\n\nUse API_GITORA with [your domain]/api.\n\nCode example omitted. See the article for the code.\n\nContinue.", 'inline code remains and pre block becomes an omission notice');
foreach ([
    '<p>[unknown_shortcode]</p>',
    '<!-- wp:vendor/paywall --><p>Hidden</p><!-- /wp:vendor/paywall -->',
    '<figure class="wp-block-table"><table><tr><td>cell</td></tr></table></figure>',
    '<p><span>[protected</span><span>_content]</span></p>',
] as $unsupported) {
    $classic->post_content = $unsupported;
    llp_error(ListenLaterPublisher\article_text($classic), 'ambiguous shortcode, block, or table fails closed');
}

// Nested list items retain their own prose around child blocks, in source order.
$nested = clone $post;
$nested->post_title = 'Nested list';
$nested->post_content = '<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Parent item<!-- wp:list --><ul class="wp-block-list"><!-- wp:list-item --><li>Child item</li><!-- /wp:list-item --></ul><!-- /wp:list -->Parent ending</li><!-- /wp:list-item --><!-- wp:list-item --><li>Sibling item</li><!-- /wp:list-item --></ul><!-- /wp:list -->';
$nested_text = ListenLaterPublisher\article_text($nested);
llp_check(!is_wp_error($nested_text), 'ordinary nested list is supported');
llp_check($nested_text === "Nested list\n\nParent item\n\nChild item\n\nParent ending\n\nSibling item", 'nested list preserves word boundaries and paragraph breaks');
llp_check(strpos($nested_text,'Parent item') !== false && strpos($nested_text,'Parent ending') !== false, 'nested list retains parent prose around child blocks');
llp_check(strpos($nested_text,'Parent item') < strpos($nested_text,'Child item') && strpos($nested_text,'Child item') < strpos($nested_text,'Parent ending') && strpos($nested_text,'Parent ending') < strpos($nested_text,'Sibling item'), 'nested list follows source reading order');

$nested->post_content = '<ul><li>Parent item<ul><li>Child item</li></ul>Parent ending</li><li>Sibling item</li></ul>';
llp_check(ListenLaterPublisher\article_text($nested) === "Nested list\n\nParent item\n\nChild item\n\nParent ending\n\nSibling item", 'classic nested list retains prose and boundaries');

// WordPress owns an empty, non-secret transport mount; Publisher owns all public UI.
$html = llp_render($id);
llp_check(substr_count($html, 'data-ll-wordpress-player="1"') === 1, 'eligible article renders one versioned remote-player mount');
llp_check(strpos($html, $service_url) !== false && strpos($html, $site_id) !== false, 'mount exposes permitted service URL and site ID');
llp_check(strpos($html, $credential) === false, 'mount never exposes site credential');
llp_check(strpos($html, 'data-save') !== false && strpos($html, 'data-status') !== false && strpos($html, 'data-play') !== false, 'mount retains all three same-origin action URLs');
llp_check(!preg_match('/<(audio|button|script|link)\b/i', $html), 'plugin contributes no public controls or asset tags to article content');
llp_check(strpos($html, 'Save this article') === false && strpos($html, 'No account needed') === false && strpos($html, 'Powered by Listen Later') === false, 'public copy is owned by the central player');
// An old installation may have stored the former opt-out; it must no longer hide attribution.
update_option('ll_publisher_show_logo', '0', false);
foreach (['comfortable', 'compact'] as $size) {
    update_option('ll_publisher_size', $size, false);
    foreach (['above', 'below'] as $placement) {
        update_option('ll_publisher_placement', $placement, false);
        $branded = llp_render($id);
        llp_check(substr_count($branded, 'data-ll-wordpress-player="1"') === 1
            && strpos($branded, 'll-credit-logo') === false
            && strpos($branded, 'Powered by Listen Later') === false,
            'legacy presentation preferences leave the central player responsible for UI in ' . $size . '/' . $placement);
    }
}
update_option('ll_publisher_size', 'comfortable', false);
update_option('ll_publisher_placement', 'above', false);
foreach (['0', '1', 'maybe'] as $value) {
    $removed_action = ListenLaterPublisher\publisher_action(['_wpnonce' => $admin_nonce, 'operation' => 'logo', 'show_logo' => $value]);
    llp_check(is_wp_error($removed_action) && $removed_action->get_error_code() === 'action', 'removed logo operation is rejected');
    llp_check(get_option('ll_publisher_show_logo') === '0', 'removed logo operation makes no settings change');
}
update_option('ll_publisher_size', 'compact', false);
foreach (['compact', 'comfortable', 'oversized'] as $size) {
    $removed_action = ListenLaterPublisher\publisher_action(['_wpnonce' => $admin_nonce, 'operation' => 'size', 'size' => $size]);
    llp_check(is_wp_error($removed_action) && $removed_action->get_error_code() === 'action', 'removed size operation is rejected for ' . $size);
    llp_check(get_option('ll_publisher_size') === 'compact', 'removed size operation leaves stored preferences unchanged');
}
update_option('ll_publisher_placement', 'below', false);
$below = llp_render($id);
llp_check(strpos($below, 'data-ll-wordpress-player') > strpos($below, 'First &amp; second.'), 'below placement follows article body');
update_option('ll_publisher_placement', 'above', false);
llp_check(strpos(llp_render($id), 'data-ll-wordpress-player') < strpos(llp_render($id), 'First &amp; second.'), 'above placement precedes article body');

ob_start();
ListenLaterPublisher\publisher_page();
$admin_html = ob_get_clean();
llp_check(strpos($admin_html, $credential) === false, 'admin page never echoes saved credential');
llp_check(!preg_match('/staging|pilot|reader account service/i', wp_strip_all_tags($admin_html)), 'admin copy omits internal rollout and service terminology');
llp_check(strpos($admin_html, 'Only enabled public posts can show the widget.') !== false, 'admin explains the public-post opt-in requirement');
llp_check(strpos($admin_html, 'Player size') === false && strpos($admin_html, 'name="size"') === false && strpos($admin_html, 'value="size"') === false && strpos($admin_html, 'Save size') === false, 'admin has no player size selector or form');
llp_check(strpos($admin_html, 'Logo in credit') === false && strpos($admin_html, 'name="show_logo"') === false && strpos($admin_html, 'value="logo"') === false && strpos($admin_html, 'Text only') === false, 'admin has no attribution opt-out control or form');
llp_check(strpos($html, $credential) === false, 'remote player transport mount contains no site credential');

// Browser status/play proxy uses trusted WordPress text and strict service request bounds.
$captured = null;
$ready_transport = function ($pre, $args, $url) use (&$captured) {
    $captured = [$args, $url];
    return llp_response(200, ['state'=>'ready', 'error'=>null, 'duration'=>83.2, 'audio_url'=>'https://evil.example/audio.mp3']);
};
add_filter('pre_http_request', $ready_transport, 10, 3);
$status = llp_request('GET', 'status', $id);
$status->set_body('{"text":"Browser-controlled text"}');
llp_check(ListenLaterPublisher\public_permission($status) === true, 'eligible article permits status checks without generation intent');
$response = ListenLaterPublisher\proxy($status);
$payload = json_decode($captured[0]['body'], true);
llp_check($captured[1] === $service_url . '/status', 'status proxy uses configured endpoint');
llp_check($payload === ['post_id'=>$id, 'text'=>get_option('ll_test_expected')], 'status proxy ignores browser body and sends trusted article text');
llp_check($captured[0]['headers']['Authorization'] === 'Bearer ' . $credential && $captured[0]['headers']['X-LL-Site'] === $site_id, 'status proxy keeps credential server-side and identifies site');
llp_check($captured[0]['timeout'] === 15 && $captured[0]['redirection'] === 0 && $captured[0]['limit_response_size'] === 16384, 'status request is bounded and cannot redirect');
llp_check($response->get_data()['audio_url'] === $service_url . '/media/' . $site_id . '/' . $id, 'ready state rewrites audio URL to registered media endpoint');
llp_check($response->get_headers()['Cache-Control'] === 'no-store', 'proxy responses are not cached');

$play = llp_request('POST', 'play', $id);
$play->set_header('x-ll-intent', 'play');
$play->set_header('origin', 'https://attacker.example');
llp_error(ListenLaterPublisher\public_permission($play), 'cross-origin Play is rejected');
$home_parts = wp_parse_url(home_url());
$origin = $home_parts['scheme'] . '://' . $home_parts['host'] . (isset($home_parts['port']) ? ':' . $home_parts['port'] : '');
$play->set_header('origin', $origin);
llp_check(ListenLaterPublisher\public_permission($play) === true, 'same-origin Play with explicit intent is allowed');
ListenLaterPublisher\proxy($play);
llp_check($captured[1] === $service_url . '/play', 'Play proxy uses configured endpoint');
remove_filter('pre_http_request', $ready_transport, 10);
$save = llp_request('POST', 'save-intent', $id);
$save->set_header('origin', $origin);
llp_error(ListenLaterPublisher\public_permission($save), 'Save requires explicit intent');
$save->set_header('x-ll-intent', 'save-intent');
llp_check(ListenLaterPublisher\public_permission($save) === true, 'same-origin Save with intent is permitted');
$save->set_header('origin', 'https://attacker.example');
llp_error(ListenLaterPublisher\public_permission($save), 'cross-origin Save is rejected');
$save->set_header('origin', $origin);
$save_url = 'https://reader.example/publisher-save.html#' . str_repeat('a',43);
$save_transport = function ($pre, $args, $url) use (&$captured, &$save_url) {
    $captured = [$args,$url];
    return llp_response(200,['save_url'=>$save_url]);
};
add_filter('pre_http_request',$save_transport,10,3);
$save_response = ListenLaterPublisher\proxy($save);
llp_check($save_response->get_data()['save_url'] === $save_url, 'Save returns the opaque website handoff');
llp_check($captured[1] === $service_url . '/save-intent', 'Save calls configured service');
llp_check(json_decode($captured[0]['body'],true)['article_url'] === get_permalink($id), 'Save metadata comes from WordPress');
$save_url = 'javascript:alert(1)';
llp_error(ListenLaterPublisher\proxy($save), 'unsafe handoff scheme rejected');
remove_filter('pre_http_request',$save_transport,10);


// Match the real service's error-only response contract, including allowance failures.
foreach ([400,401,403,404,409,413,429,503] as $failure_code) {
    $message = $failure_code === 429 ? 'The preparation queue is full. Please try later.' : 'Narration is unavailable for this article.';
    $failure_transport = function ($pre,$args,$url) use ($failure_code,$message) { return llp_response($failure_code,['error'=>$message]); };
    add_filter('pre_http_request',$failure_transport,10,3);
    $failure_result = ListenLaterPublisher\proxy($status);
    llp_check($failure_result instanceof WP_REST_Response && $failure_result->get_status() === $failure_code, 'service HTTP error status passes through the proxy');
    llp_check($failure_result->get_data() === ['error'=>$message], 'service actionable error message survives without a queue state');
    remove_filter('pre_http_request',$failure_transport,10);
}
llp_error(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>['error'=>'not a success state']],$id), 'successful response still requires a valid queue state');
llp_error(ListenLaterPublisher\normalize_queue_response(['code'=>429,'data'=>['error'=>['invalid']]],$id), 'malformed error response is rejected');
$cleanup_pending = ['error'=>'Article cleanup is busy. Try again shortly.', 'code'=>'article_cleanup_pending'];
$pending = ListenLaterPublisher\normalize_queue_response(['code'=>409,'data'=>$cleanup_pending],$id);
llp_check($pending->get_status()===409 && $pending->get_data()===$cleanup_pending, 'pending cleanup reaches the player');
$unrelated = ListenLaterPublisher\normalize_queue_response(['code'=>503,'data'=>$cleanup_pending],$id);
llp_check(!isset($unrelated->get_data()['code']), 'cleanup code is only forwarded for a conflict');

// Direct service callbacks re-check connected state and explicit eligibility.
$authorize = llp_request('GET', 'authorize', $id);
$authorize->set_header('authorization', 'Bearer ' . $credential);
$authorize_result = rest_do_request($authorize);
llp_check($authorize_result->get_status() === 200 && $authorize_result->get_data() === ['post_id'=>$id, 'public'=>true], 'authenticated service can authorize eligible public post');
$authorize->set_header('authorization', 'Bearer wrong');
llp_check(rest_do_request($authorize)->get_status() === 403, 'authorize rejects wrong credential');
$authorize->set_header('authorization', 'Bearer ' . $credential);
foreach (['private', 'draft', 'trash'] as $status_name) {
    wp_update_post(['ID'=>$id, 'post_status'=>$status_name]);
    llp_check(rest_do_request($authorize)->get_status() !== 200, $status_name . ' post cannot be authorized');
}
wp_update_post(['ID'=>$id, 'post_status'=>'publish', 'post_password'=>'secret']);
llp_check(rest_do_request($authorize)->get_status() !== 200, 'password-protected post cannot be authorized');
wp_update_post(['ID'=>$id, 'post_password'=>'']);
delete_post_meta($id, '_ll_publisher_enabled');
llp_check(rest_do_request($authorize)->get_status() !== 200, 'opted-out post cannot be authorized');
update_post_meta($id, '_ll_publisher_enabled', '1');

// Disconnect always hides the widget locally, even when remote disconnect fails.
$disconnect_transport = function ($pre, $args, $url) use (&$captured) {
    $captured = [$args, $url];
    return new WP_Error('offline', 'fixture transport offline');
};
add_filter('pre_http_request', $disconnect_transport, 10, 3);
$disconnect_result = ListenLaterPublisher\publisher_action(['_wpnonce'=>$admin_nonce, 'operation'=>'disconnect']);
llp_error($disconnect_result, 'remote disconnect failure produces an accurate admin error');
llp_check(!ListenLaterPublisher\configured(), 'remote disconnect failure still clears local connected state');
llp_check(strpos(llp_render($id), 'data-ll-wordpress-player') === false, 'failed remote disconnect still hides widget locally');
llp_check($captured[1] === $service_url . '/disconnect', 'disconnect calls configured service endpoint');
llp_check(json_decode($captured[0]['body'], true) === [], 'disconnect sends an empty JSON object');
remove_filter('pre_http_request', $disconnect_transport, 10);

// Route list includes the explicitly invoked Save handoff.
$routes = rest_get_server()->get_routes();
llp_check(isset($routes['/listenlater-publisher/v1/connection-proof']), 'connection proof route is registered');
llp_check(isset($routes['/listenlater-publisher/v1/posts/(?P<id>\\d+)/authorize']), 'authorize route is registered');
llp_check(isset($routes['/listenlater-publisher/v1/posts/(?P<id>\\d+)/status']), 'status route is registered');
llp_check(isset($routes['/listenlater-publisher/v1/posts/(?P<id>\\d+)/play']), 'play route is registered');
llp_check(isset($routes['/listenlater-publisher/v1/posts/(?P<id>\\d+)/save-intent']), 'Save handoff route is registered');

// Explicit v2 opt-in leaves all earlier legacy checks unchanged.
define('LL_PUBLISHER_PROTOCOL', 2);
define('LL_PUBLISHER_SOURCE_EPOCH', 0);
define('LL_PUBLISHER_ADMIN_CREDENTIAL', str_repeat('c',43));
update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',$site_url);
wp_update_post(['ID'=>$id,'post_status'=>'publish','post_password'=>'']);update_post_meta($id,'_ll_publisher_enabled','1');
$v2calls=[];
$v2transport=function($pre,$args,$url) use (&$v2calls) {
    $v2calls[]=[$url,$args];
    if(str_ends_with($url,'/protocol')) return llp_response(200,['protocol'=>2,'source_epoch'=>0]);
    return llp_response(200,['state'=>'preparing','save_available'=>true]);
};
add_filter('pre_http_request',$v2transport,10,3);
llp_check(ListenLaterPublisher\connect_site()===true,'v2 connection negotiates protocol');
$snapshot=ListenLaterPublisher\source_snapshot($id);
llp_check(!is_wp_error($snapshot) && $snapshot['protocol']===2,'v2 snapshot generated');
$replay=ListenLaterPublisher\source_snapshot($id);
llp_check($snapshot===$replay,'identical snapshot does not advance sequence');
wp_update_post(['ID'=>$id,'post_title'=>'Changed source title']);
$changed=ListenLaterPublisher\source_snapshot($id);
llp_check($changed['source_sequence']===$snapshot['source_sequence']+1,'changed source increments sequence');
$request=llp_request('POST','play',$id);
$result=ListenLaterPublisher\protocol_proxy(get_post($id),'play',$request);
llp_check($result['code']===200,'v2 Play uses negotiated transport');
$sent=json_decode(end($v2calls)[1]['body'],true);
llp_check(array_keys($sent)===['post_id','source_epoch','source_sequence','source_digest'],'v2 sends source authority without browser text or tenant selection');
llp_check(end($v2calls)[0]===$service_url.'/publisher-site/play','v2 routes to Java authority');
llp_check(!isset(end($v2calls)[1]['headers']['X-LL-Admin-Authorization']),'public Play cannot carry editor credential');
wp_set_current_user(0);
llp_error(ListenLaterPublisher\protocol_proxy(get_post($id),'regenerate',$request),'anonymous editorial request rejected');
wp_set_current_user(1);$request->set_header('x-wp-nonce',wp_create_nonce('wp_rest'));$request->set_param('request_key','12345678-1234-1234-1234-123456789abc');
$result=ListenLaterPublisher\protocol_proxy(get_post($id),'regenerate',$request);
llp_error($result,'old editorial proxy cannot bypass preview confirmation; use the dedicated adapter');
remove_filter('pre_http_request',$v2transport,10);
$mismatch=function(){return llp_response(200,['protocol'=>1]);};add_filter('pre_http_request',$mismatch);
llp_error(ListenLaterPublisher\negotiate_protocol(),'v2 never silently downgrades to legacy');remove_filter('pre_http_request',$mismatch);
$recording='22222222-2222-2222-2222-222222222222';$article='11111111-1111-1111-1111-111111111111';
$ready=['protocol'=>2,'state'=>'ready','article_id'=>$article,'recording_id'=>$recording,'audio_url'=>'https://evil.example/','save_available'=>true,'guest_listening_available'=>true];
$normalized=ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id);
llp_check($normalized->get_data()['audio_url']===$service_url.'/media/'.$article.'/'.$recording,'v2 pins playback to explicit recording on configured origin');
llp_check($normalized->get_data()['guest_listening_available']===true,'server guest capability reaches only the eligible article player');
$ready['guest_listening_available']=false;
llp_check(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['guest_listening_available']===false,'member-only capability cannot advertise no-account listening');
$subscription='https://www.listenlater.net/publisher-podcasts/'.$article;
$ready['podcast']=['enabled'=>true,'show_in_player'=>true,'subscription_url'=>$subscription,'private'=>'secret'];
llp_check(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['podcast']===['enabled'=>false],'legacy saved preference cannot enable website subscription');
$ready['podcast']['player_subscription_enabled']=true;
$podcast=ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['podcast'];
llp_check($podcast===['enabled'=>true,'player_subscription_enabled'=>true,'show_in_player'=>true,'subscription_url'=>$subscription],'typed retained subscription projection preserves explicit gate and strips private data');
foreach ([false,'true',null,1] as $gate) {
 $ready['podcast']['player_subscription_enabled']=$gate;
 llp_check(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['podcast']===['enabled'=>false],'nonboolean or disabled subscription gate removed');
}
$ready['podcast']['player_subscription_enabled']=true;
foreach ([false,'true',null] as $enabled) {
 $ready['podcast']['enabled']=$enabled;
 llp_check(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['podcast']===['enabled'=>false],'nonboolean or disabled subscription hidden');
}
foreach (['https://evil.example/publisher-podcasts/'.$article,$subscription.'?x=1',$subscription.'#x','http://www.listenlater.net/publisher-podcasts/'.$article] as $url) {
 $ready['podcast']=['enabled'=>true,'player_subscription_enabled'=>true,'show_in_player'=>true,'subscription_url'=>$url];
 llp_check(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id)->get_data()['podcast']===['enabled'=>false],'untrusted subscription link removed');
}
$ready['recording_id']='../../other';
llp_error(ListenLaterPublisher\normalize_queue_response(['code'=>200,'data'=>$ready],$id),'v2 rejects malformed recording identity');
$authSnapshot=llp_request('GET','snapshot',$id);
llp_check(rest_do_request($authSnapshot)->get_status()===403,'snapshot requires server credential');
$authSnapshot->set_header('authorization','Bearer '.ListenLaterPublisher\site_credential());
llp_check(rest_do_request($authSnapshot)->get_status()===200,'authenticated snapshot callback works');
add_option('ll_publisher_snapshot_lock_'.$id,'held','',false);
llp_error(ListenLaterPublisher\source_snapshot($id),'concurrent snapshot fails closed without duplicate sequence');delete_option('ll_publisher_snapshot_lock_'.$id);
wp_set_current_user(0);
$_POST = [];
echo "PASS: $checks WordPress staging integration checks; WordPress " . get_bloginfo('version') . '; PHP ' . PHP_VERSION . "\n";
