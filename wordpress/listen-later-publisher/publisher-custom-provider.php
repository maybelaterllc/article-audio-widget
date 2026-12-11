<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;

const PROVIDER_OPTION = 'll_publisher_provider';

function provider_settings() {
    // Configuration is effective before activation and before any public request.
    if (defined('LL_PUBLISHER_PROVIDER')) {
        if (LL_PUBLISHER_PROVIDER === 'listen-later') return ['mode'=>'listen-later'];
        if (LL_PUBLISHER_PROVIDER !== 'custom') return ['mode'=>'invalid'];
        return ['mode'=>'custom',
            'api_base'=>defined('LL_PUBLISHER_CUSTOM_API_BASE') ? LL_PUBLISHER_CUSTOM_API_BASE : '',
            'token'=>defined('LL_PUBLISHER_CUSTOM_TOKEN') ? LL_PUBLISHER_CUSTOM_TOKEN : '',
            'origins'=>defined('LL_PUBLISHER_CUSTOM_ORIGINS') ? LL_PUBLISHER_CUSTOM_ORIGINS : []];
    }
    $settings = get_option(PROVIDER_OPTION, []);
    return is_array($settings) ? $settings : ['mode'=>'invalid'];
}

function using_custom_provider() {
    return (provider_settings()['mode'] ?? 'listen-later') !== 'listen-later';
}

function custom_url_parts($raw) {
    if (!is_string($raw) || strlen($raw) > 2048 || preg_match('~[\x00-\x20\\\\]~', $raw)
        || !filter_var($raw, FILTER_VALIDATE_URL)) return null;
    $parts = wp_parse_url($raw);
    if (!is_array($parts) || empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])) return null;
    $scheme = strtolower($parts['scheme'] ?? '');
    $host = strtolower(rtrim($parts['host'], '.'));
    if (preg_match('/(?:^|\.)listenlater\.net$/D', $host)) return null;
    $loopback = defined('LL_PUBLISHER_ALLOW_LOOPBACK') && LL_PUBLISHER_ALLOW_LOOPBACK === true
        && $scheme === 'http' && $host === '127.0.0.1';
    if ($scheme !== 'https' && !$loopback) return null;
    $port = $parts['port'] ?? ($scheme === 'https' ? 443 : 80);
    if ($port < 1 || $port > 65535) return null;
    $parts['origin'] = $scheme.'://'.strtolower($parts['host'])
        . ($port === ($scheme === 'https' ? 443 : 80) ? '' : ':'.$port);
    $parts['loopback'] = $loopback;
    return $parts;
}

function custom_base($raw) {
    return custom_url_parts($raw) && !strpbrk($raw, '?#') ? rtrim($raw, '/') : '';
}

function custom_config() {
    $settings = provider_settings();
    if (($settings['mode'] ?? null) !== 'custom' || custom_base($settings['api_base'] ?? null) === '') return null;
    if (!is_string($settings['token'] ?? '') || !is_array($settings['origins'] ?? [])) return null;
    $token = $settings['token'] ?? '';
    if ($token !== '' && !preg_match('~\A[A-Za-z0-9._+/\x7e=-]{1,2048}\z~D', $token)) return null;
    $origins = [];
    foreach ($settings['origins'] ?? [] as $origin) {
        $parts = custom_url_parts($origin);
        if (!$parts || !in_array($parts['path'] ?? '', ['', '/'], true) || strpbrk($origin, '?#')) return null;
        $origins[] = $parts['origin'];
    }
    return array_replace($settings, ['token'=>$token, 'origins'=>array_values(array_unique($origins))]);
}

function save_provider_settings($input) {
    if (defined('LL_PUBLISHER_PROVIDER')) return new \WP_Error('provider', 'The audio backend is configured in wp-config.php.');
    $mode = $input['provider_mode'] ?? null;
    if (!in_array($mode, ['listen-later', 'custom'], true)) {
        return new \WP_Error('provider', 'Choose Listen Later or a custom backend.');
    }
    $previous = provider_settings();
    if ($mode === 'listen-later') {
        update_option(PROVIDER_OPTION, array_replace($previous, ['mode'=>$mode]), false);
        return true;
    }
    $raw = $input['api_base'] ?? '';
    $base = is_string($raw) ? custom_base(trim($raw)) : '';
    if ($base === '') return new \WP_Error('provider_url', 'Enter a valid HTTPS custom API base, including its path prefix.');
    $extra = $input['provider_origins'] ?? '';
    if (!is_string($extra) || strlen($extra) > 2048) return new \WP_Error('provider_origins', 'Enter valid HTTPS origins.');
    $origins = [];
    foreach (preg_split('/\s+/', trim($extra), -1, PREG_SPLIT_NO_EMPTY) as $entry) {
        $parts = custom_url_parts($entry);
        if (!$parts || !in_array($parts['path'] ?? '', ['', '/'], true) || strpbrk($entry, '?#')) {
            return new \WP_Error('provider_origins', 'Use HTTPS origins without a path, query or fragment.');
        }
        $origins[] = $parts['origin'];
    }
    $token = $input['provider_token'] ?? '';
    if (!is_string($token) || ($token !== '' && !preg_match('~\A[A-Za-z0-9._+/\x7e=-]{1,2048}\z~D', $token))) {
        return new \WP_Error('provider_token', 'Enter a valid bearer token.');
    }
    if (!empty($input['clear_provider_token'])) $token = '';
    elseif ($token === '' && ($previous['api_base'] ?? null) === $base) $token = $previous['token'] ?? '';

    update_option(PROVIDER_OPTION, ['mode'=>$mode, 'api_base'=>$base, 'origins'=>array_values(array_unique($origins)),
        'token'=>$token], false);
    return true;
}

function custom_provider_panel() {
    $settings = provider_settings();
    $mode = using_custom_provider() ? 'custom' : 'listen-later';
    if (defined('LL_PUBLISHER_PROVIDER')) {
        echo '<section class="card"><h2>Audio backend</h2><p>The audio backend is configured in wp-config.php.</p></section>';
        return;
    }
    echo '<section class="card"><h2>Audio backend</h2>';
    $body = '<p><label for="ll-provider-mode">Provider</label> <select id="ll-provider-mode" name="provider_mode">'
        . '<option value="listen-later"'.selected($mode,'listen-later',false).'>Listen Later</option>'
        . '<option value="custom"'.selected($mode,'custom',false).'>Custom backend</option></select></p>'
        . '<p><label for="ll-provider-api">Custom API base</label><br><input class="regular-text" id="ll-provider-api" name="api_base" type="url" '
        . 'value="'.esc_attr($settings['api_base'] ?? '').'" placeholder="https://audio.example.com/widget/v1"></p>'
        . '<p><label for="ll-provider-origins">Additional trusted origins (optional)</label><br><input class="regular-text" id="ll-provider-origins" '
        . 'name="provider_origins" value="'.esc_attr(implode(' ', $settings['origins'] ?? [])).'"></p>'
        . '<p class="description">List space-separated media or Save origins when they differ from the API origin.</p>'
        . '<p><label for="ll-provider-token">Custom bearer token (optional)</label><br><input class="regular-text" id="ll-provider-token" '
        . 'name="provider_token" type="password" maxlength="2048" autocomplete="new-password"></p>'
        . '<p><label><input type="checkbox" name="clear_provider_token" value="1"> Clear saved custom token</label></p>'
        . '<button class="button button-primary" type="submit">Save audio backend</button>';
    publisher_form('provider', $body);
    echo '</section>';
}

function custom_public_permission($request) {
    $id = (int) $request->get_url_params()['id'];
    if (!custom_config() || !eligible(get_post($id))) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    }
    if ($request->get_header('origin') !== site_origin() || $request->get_header('x-ll-intent') !== basename($request->get_route())) {
        return new \WP_Error('invalid_origin', 'Please use the article player on this website.', ['status'=>403]);
    }
    return true;
}

function custom_destination($raw, $config, $save = false) {
    $parts = custom_url_parts($raw);
    $base = custom_url_parts($config['api_base']);
    if (!$parts || (!$save && str_contains($raw, '#')) || !in_array($parts['origin'], [$base['origin'], ...$config['origins']], true)) {
        return null;
    }
    return $raw;
}

function custom_provider_response($data, $config, $action) {
    if (!is_array($data)) return null;
    if ($action === 'save-intent') {
        $destination = custom_destination($data['open_url'] ?? null, $config, true);
        return $destination === null ? null : ['open_url'=>$destination];
    }
    $state = $data['state'] ?? null;
    if (!in_array($state, ['idle', 'preparing', 'ready', 'failed', 'unavailable'], true)) return null;
    $result = ['state'=>$state];
    if ($state === 'unavailable') return $result;
    if ($state === 'ready') {
        $result['audio_url'] = custom_destination($data['audio_url'] ?? null, $config);
        if ($result['audio_url'] === null) return null;
        $seconds = $data['duration_seconds'] ?? null;
        if ((is_int($seconds) || is_float($seconds)) && is_finite($seconds) && $seconds > 0) $result['duration_seconds'] = $seconds;
    }
    $seconds = $data['retry_after_seconds'] ?? null;
    if ($state === 'preparing' && (is_int($seconds) || is_float($seconds)) && is_finite($seconds)) {
        $result['retry_after_seconds'] = max(0, min(30, $seconds));
    }
    $label = $data['save']['label'] ?? null;
    if (is_string($label) && trim($label) !== '' && strlen($label) <= 400 && !preg_match('/[\x00-\x1f\x7f]/', $label)) {
        $result['save'] = ['label'=>$label];
    }
    return $result;
}

function custom_provider_proxy($request) {
    $config = custom_config();
    $id = (int) $request->get_url_params()['id'];
    $action = basename($request->get_route());
    $post = get_post($id);
    if (!$config || !eligible($post)) return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    $url = get_permalink($post);
    $endpoint = $config['api_base'].'/'.$action;
    $headers = ['Content-Type'=>'application/json', 'Accept'=>'application/json'];
    if (($config['token'] ?? '') !== '') $headers['Authorization'] = 'Bearer '.$config['token'];
    $args = ['headers'=>$headers, 'body'=>wp_json_encode(['article_url'=>$url]), 'timeout'=>12,
        'redirection'=>0, 'limit_response_size'=>16385];
    $response = custom_url_parts($config['api_base'])['loopback']
        ? wp_remote_post($endpoint, $args) : wp_safe_remote_post($endpoint, $args);
    clean_post_cache($id);
    if (custom_config() !== $config || !eligible(get_post($id)) || get_permalink($id) !== $url) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status'=>403]);
    }
    if (is_wp_error($response)) return new \WP_Error('provider_unavailable', 'The audio backend could not be reached.', ['status'=>503]);
    $status = (int) wp_remote_retrieve_response_code($response);
    $cache = ['Cache-Control'=>'no-store', 'X-Content-Type-Options'=>'nosniff'];
    if ($status !== 200) {
        $retry = wp_remote_retrieve_header($response, 'retry-after');
        if (is_string($retry) && preg_match('/\A[0-9]{1,5}\z/', $retry)) $cache['Retry-After'] = (string) min(30, (int) $retry);
        return new \WP_REST_Response(['error'=>'The audio backend could not complete the request.'],
            in_array($status, [400, 401, 403, 404, 409, 410, 422, 429], true) ? $status : 503, $cache);
    }
    $raw = wp_remote_retrieve_body($response);
    $data = strlen($raw) <= 16384 ? custom_provider_response(json_decode($raw, true), $config, $action) : null;
    if ($data === null) return new \WP_Error('provider_response', 'The audio backend returned an invalid response.', ['status'=>503]);
    return new \WP_REST_Response($data, 200, $cache);
}

function custom_player_markup($id) {
    $config = custom_config();
    if (!$config) return '';
    $base = rest_url(REST_NAMESPACE.'/custom/posts/'.$id.'/');
    return '<div data-article-player-wordpress="1" data-provider="'.esc_url($config['api_base'])
        .'" data-provider-origins="'.esc_attr(implode(' ', $config['origins']))
        .'" data-status="'.esc_url($base.'status').'" data-play="'.esc_url($base.'play')
        .'" data-save="'.esc_url($base.'save-intent').'"></div>';
}

add_action('rest_api_init', function () {
    foreach (['status', 'play', 'save-intent'] as $action) {
        register_rest_route(REST_NAMESPACE, '/custom/posts/(?P<id>[1-9]\d*)/'.$action, [
            'methods'=>'POST', 'permission_callback'=>__NAMESPACE__.'\\custom_public_permission',
            'callback'=>__NAMESPACE__.'\\custom_provider_proxy',
        ]);
    }
});
