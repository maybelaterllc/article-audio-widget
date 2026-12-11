<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;

// Local snapshot of Publisher's selectable Economy voices. Settings work offline.
const ECONOMY_VOICES = [
    'af_heart' => 'Heart — English (United States)',
    'af_bella' => 'Bella — English (United States)',
    'bf_emma' => 'Emma — English (United Kingdom)',
    'bm_george' => 'George — English (United Kingdom)',
    'zf_xiaobei' => 'Xiaobei — Chinese (China)',
    'zf_xiaoxiao' => 'Xiaoxiao — Chinese (China)',
    'zm_yunjian' => 'Yunjian — Chinese (China)',
    'zm_yunxi' => 'Yunxi — Chinese (China)',
    'ef_dora' => 'Dora — Spanish',
    'em_alex' => 'Alex — Spanish',
    'ff_siwis' => 'Siwis — French',
    'hf_alpha' => 'Alpha — Hindi (India)',
    'hm_omega' => 'Omega — Hindi (India)',
    'if_sara' => 'Sara — Italian (Italy)',
    'im_nicola' => 'Nicola — Italian (Italy)',
    'pf_dora' => 'Dora — Portuguese (Brazil)',
    'pm_alex' => 'Alex — Portuguese (Brazil)',
];

function drop_in_voice() {
    $voice = get_option('ll_publisher_drop_in_voice', 'af_heart');
    return is_string($voice) && isset(ECONOMY_VOICES[$voice]) ? $voice : 'af_heart';
}

function drop_in_origin() {
    $origin = defined('LL_PUBLISHER_CONNECTION_ORIGIN') ? LL_PUBLISHER_CONNECTION_ORIGIN : 'https://publisher.listenlater.net';
    return is_wp_error(validate_service_origin($origin)) ? '' : $origin;
}

function using_drop_in() {
    if (using_custom_provider() || get_option('ll_publisher_drop_in', '') !== '1' || drop_in_origin() === '') return false;
    // Any saved connection belongs to the existing pairing flow, including a disabled one.
    return !get_option('ll_publisher_pair_bound', []) && !get_option('ll_publisher_service_url', '')
        && !get_option('ll_publisher_site_id', '') && !get_option(CREDENTIAL_OPTION, '');
}

add_action('wp_head', function () {
    if (using_drop_in() && is_singular('post') && eligible(get_post())) {
        $voice = drop_in_voice();
        $attribute = $voice === 'af_heart' ? '' : ' data-listenlater-voice="' . esc_attr($voice) . '"';
        echo '<meta name="article-audio-widget" content="wordpress-v1"' . $attribute . '>' . "\n";
    }
});

function drop_in_markup($id) {
    $base = rest_url(REST_NAMESPACE . '/posts/' . $id . '/');
    return '<div data-ll-wordpress-player="1" data-listenlater-drop-in="1" data-site-id="automatic"'
        . ' data-service-origin="' . esc_url(drop_in_origin()) . '" data-status="' . esc_url($base . 'status')
        . '" data-play="' . esc_url($base . 'play') . '" data-save="' . esc_url($base . 'save-intent') . '"></div>';
}

function drop_in_request($path, $payload, $origin) {
    $response = wp_remote_post(drop_in_origin() . $path, [
        'headers'=>['Content-Type'=>'application/json', 'Accept'=>'application/json', 'Origin'=>$origin],
        'body'=>wp_json_encode($payload), 'timeout'=>20, 'redirection'=>0, 'limit_response_size'=>16385,
    ]);
    if (is_wp_error($response)) return new \WP_Error('service_unavailable', 'Audio is temporarily unavailable. Please try again.', ['status'=>503]);
    $raw = wp_remote_retrieve_body($response);
    $data = strlen($raw) <= 16384 ? json_decode($raw, true) : null;
    if (!is_array($data)) return new \WP_Error('service_response', 'Audio is temporarily unavailable. Please try again.', ['status'=>503]);
    return ['code'=>(int) wp_remote_retrieve_response_code($response), 'data'=>$data];
}

function drop_in_response($result, $action) {
    if (is_wp_error($result)) return $result;
    $status = $result['code'];
    $data = $result['data'];
    $headers = ['Cache-Control'=>'no-store', 'X-Content-Type-Options'=>'nosniff'];
    if ($status !== 200) {
        $body = ['error'=>'Audio is temporarily unavailable. Please try again.'];
        foreach (['code', 'retry_at'] as $key) {
            if (is_string($data[$key] ?? null) && strlen($data[$key]) <= 128) $body[$key] = sanitize_text_field($data[$key]);
        }
        return new \WP_REST_Response($body, in_array($status, [400, 401, 403, 404, 409, 410, 413, 422, 429], true) ? $status : 503, $headers);
    }
    if ($action === 'save-intent') {
        $url = $data['save_url'] ?? '';
        $parts = is_string($url) ? wp_parse_url($url) : false;
        $loopback = defined('LL_PUBLISHER_ALLOW_LOOPBACK') && LL_PUBLISHER_ALLOW_LOOPBACK === true
            && ($parts['scheme'] ?? '') === 'http' && ($parts['host'] ?? '') === '127.0.0.1';
        if (!$parts || isset($parts['user']) || isset($parts['pass']) || isset($parts['query'])
            || ($parts['path'] ?? '') !== '/publisher-save.html'
            || !preg_match('/\A[A-Za-z0-9_-]{43}\z/', $parts['fragment'] ?? '')
            || (($parts['scheme'] ?? '') !== 'https' && !$loopback)) {
            return new \WP_Error('save_unavailable', 'Saving is unavailable. Please try again.', ['status'=>503]);
        }
        return new \WP_REST_Response(['save_url'=>$url], 200, $headers);
    }
    if (!in_array($data['state'] ?? null, ['idle', 'preparing', 'ready', 'failed', 'unavailable', 'private', 'disabled', 'deleted', 'removed'], true)) {
        return new \WP_Error('service_response', 'Audio is temporarily unavailable. Please try again.', ['status'=>503]);
    }
    $body = array_intersect_key($data, array_flip(['state', 'save_available', 'guest_listening_available', 'duration', 'podcast']));
    if ($data['state'] === 'ready') {
        // The configured service selects its media host. Post markup and request parameters cannot select it.
        $url = $data['audio_url'] ?? null;
        $parts = is_string($url) ? wp_parse_url($url) : false;
        $loopback = defined('LL_PUBLISHER_ALLOW_LOOPBACK') && LL_PUBLISHER_ALLOW_LOOPBACK === true
            && ($parts['scheme'] ?? '') === 'http' && ($parts['host'] ?? '') === '127.0.0.1';
        if (!$parts || empty($parts['host']) || isset($parts['user']) || isset($parts['pass']) || isset($parts['fragment'])
            || !str_starts_with($parts['path'] ?? '', '/media/') || (($parts['scheme'] ?? '') !== 'https' && !$loopback)) {
            return new \WP_Error('service_response', 'Audio is temporarily unavailable. Please try again.', ['status'=>503]);
        }
        $body['audio_url'] = $url;
    }
    return new \WP_REST_Response($body, 200, $headers);
}

function drop_in_proxy($request) {
    $id = (int) $request['id'];
    $action = basename($request->get_route());
    if (!using_drop_in() || !eligible(get_post($id)) || !in_array($action, ['status', 'play', 'save-intent'], true)) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    }
    $url = get_permalink($id);
    $parts = wp_parse_url($url);
    $origin = $parts['scheme'] . '://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    $service = drop_in_origin();
    $cache_key = 'll_publisher_drop_in_' . hash('sha256', $service . "\n" . $origin);
    $site_id = get_transient($cache_key);
    if (!is_string($site_id) || !preg_match('/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/', $site_id)) {
        $bootstrap = drop_in_request('/publisher-drop-in/bootstrap', ['article_url'=>$url], $origin);
        if (is_wp_error($bootstrap)) return $bootstrap;
        if ($bootstrap['code'] !== 200) return drop_in_response($bootstrap, $action);
        $site_id = $bootstrap['data']['site_id'] ?? null;
        if (!is_string($site_id) || !preg_match('/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/', $site_id)
            || ($bootstrap['data']['coverage'] ?? null) !== 'automatic') {
            return new \WP_Error('service_response', 'Audio is temporarily unavailable. Please try again.', ['status'=>503]);
        }
        set_transient($cache_key, $site_id, 3600);
    }
    clean_post_cache($id);
    if (!using_drop_in() || !eligible(get_post($id)) || get_permalink($id) !== $url || drop_in_origin() !== $service) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    }
    $result = drop_in_request('/publisher-generic/' . $action, ['site_id'=>$site_id, 'article_url'=>$url], $origin);
    if (!is_wp_error($result) && in_array($result['code'], [401, 403, 404, 410], true)) delete_transient($cache_key);
    clean_post_cache($id);
    if (!using_drop_in() || !eligible(get_post($id)) || get_permalink($id) !== $url || drop_in_origin() !== $service) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    }
    return drop_in_response($result, $action);
}
