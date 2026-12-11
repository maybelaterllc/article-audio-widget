<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;
const PAIR_PENDING = 'll_publisher_pair_pending';
const PAIR_BOUND = 'll_publisher_pair_bound';
const EDITORIAL_CREDENTIAL_OPTION = 'll_publisher_editorial_credential';
function pairing_configured() {
    return !using_custom_provider() && defined('LL_PUBLISHER_CONNECTION_ORIGIN') && !is_wp_error(validate_service_origin(LL_PUBLISHER_CONNECTION_ORIGIN));
}
function pairing_token() { return rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '='); }
function pairing_valid_token($value) {
    return is_string($value) && preg_match('/\A[A-Za-z0-9_-]{43}\z/', $value) && rtrim(strtr(base64_encode(base64_decode(strtr($value, '-_', '+/'), true)), '+/', '-_'), '=') === $value;
}
function pairing_error() { return new \WP_Error('pairing', 'Connection could not be verified. Retry the pending connection or request a new code.', ['status'=>503]); }
// Keep transport facts separate from the pairing payload, which contains credentials.
function pairing_failure($operation, $phase, $status = null, $reference = null) {
    $event = ['event'=>'publisher_pairing_failed', 'operation'=>$operation, 'phase'=>$phase];
    if (is_int($status) && $status >= 100 && $status <= 599) $event['http_status'] = $status;
    $event['support_reference'] = is_string($reference) && preg_match('/\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z/', $reference)
        ? $reference : wp_generate_uuid4();
    error_log(wp_json_encode($event));
    $message = $operation === 'check_connection'
        ? 'Connection status could not be confirmed. Try checking the connection again.'
        : 'Connection could not be verified. Retry the pending connection or request a new code.';
    return new \WP_Error('pairing', $message . ' Support reference ' . $event['support_reference'], ['status'=>503]);
}
function pairing_result_error($operation, $result, $phase) {
    if (is_wp_error($result)) return pairing_failure($operation, 'transport');
    return pairing_failure($operation, $result['invalid_json'] ? 'response_format' : $phase, $result['code'], $result['reference']);
}
function pairing_remote($route, $body, $credential = null, $editorial = null) {
    if (!pairing_configured() || !in_array($route, ['redeem','status'], true)) return pairing_error();
    $headers = ['Content-Type'=>'application/json', 'Accept'=>'application/json'];
    if ($credential !== null) $headers['Authorization'] = 'Bearer ' . $credential;
    if ($editorial !== null) $headers['X-LL-Admin-Authorization'] = 'Bearer ' . $editorial;
    $response = wp_remote_post(LL_PUBLISHER_CONNECTION_ORIGIN . '/publisher-connection/' . $route, [
        'headers'=>$headers, 'body'=>wp_json_encode($body), 'timeout'=>12, 'redirection'=>0, 'limit_response_size'=>4096,
    ]);
    if (is_wp_error($response)) return pairing_error();
    $data = json_decode(wp_remote_retrieve_body($response), true);
    return ['code'=>(int)wp_remote_retrieve_response_code($response), 'data'=>is_array($data) ? $data : [],
        'invalid_json'=>!is_array($data), 'reference'=>wp_remote_retrieve_header($response, 'x-publisher-support-reference')];
}
function pairing_unlock($value) {
    global $wpdb;
    $wpdb->query($wpdb->prepare("DELETE FROM {$wpdb->options} WHERE option_name=%s AND option_value=%s", 'll_publisher_pair_lock', $value));
    wp_cache_delete('ll_publisher_pair_lock', 'options');
}
function pairing_submit($input) {
    // Also checked by the shared admin dispatcher; keep this boundary safe to call directly.
    if (!current_user_can('manage_options') || !isset($input['_wpnonce']) || !is_string($input['_wpnonce']) || !wp_verify_nonce($input['_wpnonce'], 'll_publisher_settings')) return new \WP_Error('forbidden','Administrator authorization required.',['status'=>403]);
    if (!pairing_configured()) return pairing_error();
    $lock = (time()+45).':'.wp_generate_uuid4();
    if (!add_option('ll_publisher_pair_lock', $lock, '', false)) {
        $old = get_option('ll_publisher_pair_lock', '');
        if (is_string($old) && preg_match('/\A[0-9]+:/', $old) && (int)$old < time()) pairing_unlock($old);
        if (!add_option('ll_publisher_pair_lock', $lock, '', false)) return new \WP_Error('pairing_busy','Connection is busy. Retry shortly.',['status'=>409]);
    }
    try {
        $home = untrailingslashit(home_url());
        $pending = get_option(PAIR_PENDING, []);
        if (($input['operation'] ?? '') === 'pair_code' || ($input['operation'] ?? '') === 'pair_new_site') {
            $code = isset($input['connection_code']) && is_string($input['connection_code']) ? trim($input['connection_code']) : '';
            if (!pairing_valid_token($code)) return pairing_error();
            if (!$pending || ($pending['code'] ?? '') !== $code || (($input['operation'] ?? '') === 'pair_new_site' && ($pending['installation_id'] ?? '') === get_option('ll_publisher_installation_id', ''))) {
                $installation = get_option('ll_publisher_installation_id', '');
                if (!$installation || ($input['operation'] ?? '') === 'pair_new_site') $installation = wp_generate_uuid4();
                $pending = ['code'=>$code,'home_url'=>$home,'installation_id'=>$installation,'request_id'=>wp_generate_uuid4(),'proof_secret'=>pairing_token(),'credential'=>pairing_token(),'enrollment_version'=>2,'editorial_credential'=>pairing_token(),'expires_at'=>time()+600];
                update_option(PAIR_PENDING, $pending, false);
            }
        }
        if (!$pending || ($pending['home_url'] ?? '') !== $home) return pairing_error();
        $v2 = ($pending['enrollment_version'] ?? null) === 2;
        if ($v2 && (!pairing_valid_token($pending['editorial_credential'] ?? null) || $pending['editorial_credential'] === $pending['credential'])) return pairing_error();
        $operation = 'status';
        $response = pairing_remote($operation, ['installation_id'=>$pending['installation_id'],'home_url'=>$home], $pending['credential'], $v2 ? $pending['editorial_credential'] : null);
        if (is_wp_error($response) || $response['code'] !== 200 || $response['invalid_json']) {
            if (($pending['expires_at'] ?? 0) <= time()) return pairing_result_error($operation, $response, 'pending_expired');
            $body = $pending; unset($body['expires_at']);
            $operation = 'redeem';
            $response = pairing_remote($operation, $body);
        }
        if (is_wp_error($response) || $response['code'] !== 200 || $response['invalid_json']) return pairing_result_error($operation, $response, 'upstream_rejection');
        $data = $response['data'];
        if (($data['home_url'] ?? '') !== $home || ($data['installation_id'] ?? '') !== $pending['installation_id'] || ($data['protocol'] ?? null) !== 2
            || !is_string($data['site_id'] ?? null) || !preg_match('/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/', $data['site_id'])
            || !is_int($data['connection_epoch'] ?? null) || $data['connection_epoch'] < 1 || !in_array($data['state'] ?? '', ['connected','preparing_storage','needs_attention'], true)) return pairing_result_error($operation, $response, 'response_validation');
        if ($v2 && (($data['editorial_ready'] ?? null) !== true || !is_int($data['credential_generation'] ?? null) || $data['credential_generation'] < 1)) return pairing_result_error($operation, $response, 'response_validation');
        update_option('ll_publisher_installation_id', $pending['installation_id'], false);
        update_option('ll_publisher_service_url', LL_PUBLISHER_CONNECTION_ORIGIN, false);
        update_option('ll_publisher_site_id', $data['site_id'], false);
        update_option(CREDENTIAL_OPTION, $pending['credential'], false);
        $bound = ['site_id'=>$data['site_id'],'installation_id'=>$pending['installation_id'],'home_url'=>$home,'connection_epoch'=>$data['connection_epoch'],'state'=>$data['state']];
        if ($v2) {
            update_option(EDITORIAL_CREDENTIAL_OPTION, $pending['editorial_credential'], false);
            $bound['editorial_ready'] = true;
            $bound['credential_generation'] = $data['credential_generation'];
        } else {
            // A legacy pending request retains its original shape; no implicit privilege upgrade.
            delete_option(EDITORIAL_CREDENTIAL_OPTION);
        }
        update_option(PAIR_BOUND, $bound, false);
        delete_option(PAIR_PENDING);
        // Acknowledgement changes connection identity only; article enablement is explicit.
        return true;
    } finally { pairing_unlock($lock); }
}
function pairing_proof($request) {
    $pending = get_option(PAIR_PENDING, []);$body = $request->get_json_params();
    if (!pairing_configured() || !$pending || ($pending['expires_at'] ?? 0) <= time() || ($pending['home_url'] ?? '') !== untrailingslashit(home_url())
        || !is_array($body) || count($body)!==3) return new \WP_Error('forbidden','Connection proof unavailable.',['status'=>403]);
    $auth = $request->get_header('authorization');
    if (!is_string($auth) || !hash_equals('Bearer '.$pending['proof_secret'], $auth)) return new \WP_Error('forbidden','Connection proof unavailable.',['status'=>403]);
    $identity = [];
    foreach (['home_url','installation_id','request_id'] as $name) {
        if (($body[$name] ?? null) !== $pending[$name]) return new \WP_Error('forbidden','Connection proof unavailable.',['status'=>403]);
        $identity[$name] = $pending[$name];
    }
    return new \WP_REST_Response($identity,200,['Cache-Control'=>'no-store']);
}
add_action('rest_api_init', function () {
    register_rest_route(REST_NAMESPACE, '/connection-proof', ['methods'=>'POST','permission_callback'=>'__return_true','callback'=>__NAMESPACE__.'\\pairing_proof']);
});
function pairing_panel() {
    if (!pairing_configured()) return;
    $bound = get_option(PAIR_BOUND, []);$pending = get_option(PAIR_PENDING, []);
    $connected = configured();
    echo '<section class="card"><h2>Connect your Listen Later Publisher account</h2>';
    if (using_drop_in()) echo '<p>The player works automatically on public posts. Connecting an account is optional.</p>';
    if ($bound) {
        $state = ($bound['home_url'] ?? '') !== untrailingslashit(home_url()) ? 'This copy needs its own registration.' : ($connected ? 'Website connected and verified.' : (($bound['state'] ?? '') === 'preparing_storage' ? 'Site verified. Preparing storage.' : 'Site verified. Check setup status in your Listen Later Publisher account.'));
        echo '<p>'.esc_html($state).'</p>';
    }
    {
        echo '<p>Add this website in your Listen Later Publisher account, then paste its connection code here. Codes expire after ten minutes.</p>';
        publisher_form('pair_code','<p><label for="ll-connection-code">Connection code</label><br><input id="ll-connection-code" name="connection_code" type="password" autocomplete="off" minlength="43" maxlength="43" required></p><button class="button button-primary">Verify this site</button>');
        if ($bound && ($bound['home_url'] ?? '') !== untrailingslashit(home_url())) publisher_form('pair_new_site','<p>This is a copied site. Add it as a new website in your Listen Later Publisher account, then paste its connection code here.</p><input name="connection_code" type="password" autocomplete="off" minlength="43" maxlength="43" required><button class="button">Register this copy as a new site</button>');
        if ($pending) publisher_form('pair_retry','<p>A connection is awaiting confirmation.</p><button class="button">Retry pending connection</button>');
    }
    if ($bound && ($bound['home_url'] ?? '') === untrailingslashit(home_url())) {publisher_form('connect','<button class="button">'.($connected ? 'Check connection' : 'Enable connection after storage is ready').'</button>');publisher_form('disconnect','<button class="button">Disconnect this WordPress site locally</button>');}
    echo '<p>Site verification does not enable narration for any articles.</p></section>';
}
