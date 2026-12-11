<?php
/**
 * Plugin Name: Listen Later Publisher
 * Description: Adds audio to public articles with Listen Later or a configured custom backend.
 * Version: 0.11.0
 * License: MIT
 * License URI: https://opensource.org/license/mit
 * Requires at least: 6.8
 * Requires PHP: 8.3
 */

namespace ListenLaterPublisher;

defined('ABSPATH') || exit;

const VERSION = '0.11.0';
const REST_NAMESPACE = 'listenlater-publisher/v1';
const CREDENTIAL_OPTION = 'll_publisher_site_credential';

function validate_service_origin($value) {
    if (!is_string($value)) {
        return new \WP_Error('service_url', 'Enter a valid narration service origin.');
    }
    $value = untrailingslashit(trim($value));
    if ($value === '' || !filter_var($value, FILTER_VALIDATE_URL)) {
        return new \WP_Error('service_url', 'Enter a valid narration service origin.');
    }
    $parts = wp_parse_url($value);
    if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host']) || isset($parts['user']) || isset($parts['pass'])
        || isset($parts['query']) || isset($parts['fragment']) || (isset($parts['path']) && $parts['path'] !== '')) {
        return new \WP_Error('service_url', 'Use the service origin only, without a path, query, fragment, or credentials.');
    }
    $scheme = strtolower($parts['scheme']);
    $host = strtolower($parts['host']);
    $loopback = defined('LL_PUBLISHER_ALLOW_LOOPBACK') && LL_PUBLISHER_ALLOW_LOOPBACK === true
        && $scheme === 'http' && $host === '127.0.0.1';
    if ($scheme !== 'https' && !$loopback) {
        return new \WP_Error('service_url', 'The narration service must use HTTPS.');
    }
    if (isset($parts['port']) && ((int) $parts['port'] < 1 || (int) $parts['port'] > 65535)) {
        return new \WP_Error('service_url', 'Enter a valid narration service port.');
    }
    $canonical = $scheme . '://' . $host . (isset($parts['port']) ? ':' . (int) $parts['port'] : '');
    if ($canonical !== $value) {
        return new \WP_Error('service_url', 'Use a canonical narration service origin.');
    }
    return $canonical;
}

function valid_site_id($value) {
    return is_string($value) && preg_match('/\A[a-z0-9][a-z0-9-]{2,62}\z/', $value) === 1;
}

function valid_credential($value) {
    return is_string($value) && preg_match('/\A[A-Za-z0-9_-]{32,128}\z/', $value) === 1;
}

function service_url() {
    return (string) get_option('ll_publisher_service_url', '');
}

function site_id() {
    return (string) get_option('ll_publisher_site_id', '');
}

function site_credential() {
    return (string) get_option(CREDENTIAL_OPTION, '');
}

function transport_configured() {
    if (using_custom_provider()) return false;
    $bound = get_option('ll_publisher_pair_bound', []);
    if ($bound && ($bound['home_url'] ?? '') !== untrailingslashit(home_url())) return false;
    return !is_wp_error(validate_service_origin(service_url()))
        && valid_site_id(site_id())
        && valid_credential(site_credential());
}

function configured() {
    if (using_custom_provider()) return custom_config() !== null;
    if (using_drop_in()) return true;
    return transport_configured() && get_option('ll_publisher_connected', '') === '1'
        && get_option('ll_publisher_connected_site', '') === untrailingslashit(home_url());
}

// One native decision for widget markup, REST permission and authoritative snapshots.
function source_visibility($post) {
    if (!($post instanceof \WP_Post) || $post->post_type !== 'post' || $post->post_status === 'trash') return 'deleted';
    if ($post->post_status !== 'publish' || $post->post_password !== '') return 'private';
    if (!configured() || !narration_enabled($post->ID)) return 'disabled';
    // Reviewed access adapters may veto native-public content. Only literal true permits it;
    // this cannot override native privacy or enable unsupported membership/paywall sites.
    try { if (apply_filters('ll_publisher_content_is_public', true, $post) !== true) return 'private'; }
    catch (\Throwable $error) { return 'private'; }
    return 'public';
}
function eligible($post) { return source_visibility($post) === 'public'; }

function service_headers() {
    return [
        'Authorization' => 'Bearer ' . site_credential(),
        'X-LL-Site' => site_id(),
        'Content-Type' => 'application/json',
    ];
}

function service_post($operation, $payload) {
    if (!transport_configured()) {
        return new \WP_Error('configuration', 'The narration service connection is not configured.');
    }
    $response = wp_remote_post(service_url() . '/' . $operation, [
        'headers' => service_headers(),
        'body' => wp_json_encode($payload),
        'timeout' => 15,
        'redirection' => 0,
        'limit_response_size' => 16384,
    ]);
    if (is_wp_error($response)) {
        return new \WP_Error('service_unavailable', 'The narration service could not be reached. Please try again.', ['status' => 503]);
    }
    $body = wp_remote_retrieve_body($response);
    if (strlen($body) > 16384) {
        return new \WP_Error('service_response', 'The narration service returned an invalid response.', ['status' => 503]);
    }
    $data = json_decode($body, true);
    if (!is_array($data)) {
        return new \WP_Error('service_response', 'The narration service returned an invalid response.', ['status' => 503]);
    }
    return ['code' => (int) wp_remote_retrieve_response_code($response), 'data' => $data];
}

function media_url($post_id) {
    return service_url() . '/media/' . rawurlencode(site_id()) . '/' . (int) $post_id;
}

function service_permission($request) {
    $credential = site_credential();
    if (!transport_configured() || !hash_equals('Bearer ' . $credential, (string) $request->get_header('authorization'))) {
        return new \WP_Error('forbidden', 'Server authorization required.', ['status' => 403]);
    }
    if (!eligible(get_post((int) $request['id']))) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status' => 403]);
    }
    return true;
}

function site_origin() {
    $parts = wp_parse_url(home_url());
    return $parts['scheme'] . '://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
}

function public_permission($request) {
    if (using_custom_provider() || !eligible(get_post((int) $request['id']))) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status' => 403]);
    }
    if (in_array(basename($request->get_route()), ['play','save-intent'], true)
        && ($request->get_header('origin') !== site_origin() || $request->get_header('x-ll-intent') !== basename($request->get_route()))) {
        return new \WP_Error('invalid_origin', 'Please use the article player on this website.', ['status' => 403]);
    }
    return true;
}

function normalize_queue_response($result, $post_id) {
    if (is_wp_error($result)) {
        return $result;
    }
    $allowed_codes = [200, 400, 401, 403, 404, 409, 410, 413, 422, 429, 503];
    $code = in_array($result['code'], $allowed_codes, true) ? $result['code'] : 503;
    $source = $result['data'];
    // Failed HTTP requests carry a safe error object, not a queue state.
    if ($code !== 200) {
        $error = isset($source['error']) && is_string($source['error'])
            ? sanitize_text_field($source['error']) : '';
        if ($error === '' || strlen($error) > 512) {
            return new \WP_Error('service_response', 'The narration service returned an invalid response.', ['status'=>503]);
        }
        $data = ['error'=>$error];
        if ($code === 409 && ($source['code'] ?? null) === 'article_cleanup_pending') {
            $data['code'] = 'article_cleanup_pending';
        }
        return new \WP_REST_Response($data, $code, ['Cache-Control'=>'no-store','X-Content-Type-Options'=>'nosniff']);
    }
    $state = isset($source['state']) && in_array($source['state'], ['idle', 'preparing', 'failed', 'ready'], true)
        ? $source['state'] : null;
    if ($state === null) {
        return new \WP_Error('service_response', 'The narration service returned an invalid response.', ['status' => 503]);
    }
    $error = isset($source['error']) && is_string($source['error']) ? sanitize_text_field($source['error']) : null;
    $duration = isset($source['duration']) && is_numeric($source['duration']) ? (float) $source['duration'] : null;
    $data = ['save_available' => ($source['save_available'] ?? false) === true,
        'guest_listening_available' => ($source['guest_listening_available'] ?? false) === true,
        'state' => $state, 'error' => $error, 'duration' => $duration, 'audio_url' => null];
    if (array_key_exists('podcast', $source)) {
        $podcast = $source['podcast'];
        $data['podcast'] = ['enabled'=>false];
        // Website subscriptions always stay on the first-party website, never the media host.
        if (is_array($podcast) && ($podcast['player_subscription_enabled'] ?? false) === true && ($podcast['enabled'] ?? false) === true && is_bool($podcast['show_in_player'] ?? null)
            && is_string($podcast['subscription_url'] ?? null)
            && preg_match('~\Ahttps://www\.listenlater\.net/publisher-podcasts/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z~', $podcast['subscription_url'])) {
            $data['podcast'] = ['enabled'=>true, 'player_subscription_enabled'=>true, 'show_in_player'=>$podcast['show_in_player'], 'subscription_url'=>$podcast['subscription_url']];
        }
    }
    if ($state === 'ready') {
        if (protocol_two()) {
            $uuid = '/\A[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\z/';
            if (($source['protocol'] ?? null) !== 2 || !is_string($source['article_id'] ?? null) ||
                !is_string($source['recording_id'] ?? null) || !preg_match($uuid, $source['article_id']) || !preg_match($uuid, $source['recording_id'])) {
                return new \WP_Error('service_response', 'Invalid recording identity.', ['status'=>503]);
            }
            $data['audio_url'] = service_url() . '/media/' . $source['article_id'] . '/' . $source['recording_id'];
        } else {
            $data['audio_url'] = media_url($post_id);
        }
    }
    return new \WP_REST_Response($data, $code, ['Cache-Control' => 'no-store', 'X-Content-Type-Options' => 'nosniff']);
}

function proxy($request) {
    $post = get_post((int) $request['id']);
    $operation = basename($request->get_route());
    if (using_drop_in()) return drop_in_proxy($request);
    if (protocol_two()) {
        $result = protocol_proxy($post, $operation, $request);
    } else {
        $text = article_text($post);
        if (is_wp_error($text)) return $text;
        $payload = ['post_id'=>$post->ID,'text'=>$text];
        if ($operation === 'save-intent') {
            $payload['title'] = html_entity_decode(wp_strip_all_tags($post->post_title), ENT_QUOTES | ENT_HTML5, 'UTF-8');
            $payload['article_url'] = get_permalink($post);
        }
        $result = service_post($operation,$payload);
    }
    clean_post_cache($post->ID);
    if (!eligible(get_post($post->ID))) {
        return new \WP_Error('unavailable', 'Narration is unavailable for this article.', ['status' => 403]);
    }
    if ($operation === 'save-intent') {
        if (is_wp_error($result)) { return $result; }
        $url = $result['data']['save_url'] ?? '';
        $parts = is_string($url) ? wp_parse_url($url) : false;
        if ($result['code'] !== 200 || !is_array($parts) || isset($parts['user']) || isset($parts['pass'])
            || isset($parts['query']) || ($parts['path'] ?? '') !== '/publisher-save.html'
            || !preg_match('/\A[A-Za-z0-9_-]{43}\z/', $parts['fragment'] ?? '')
            || (($parts['scheme'] ?? '') !== 'https' && !(defined('LL_PUBLISHER_ALLOW_LOOPBACK') && LL_PUBLISHER_ALLOW_LOOPBACK === true && ($parts['host'] ?? '') === '127.0.0.1' && ($parts['scheme'] ?? '') === 'http'))) {
            return new \WP_Error('save_unavailable', 'Saving is unavailable. Please try again.', ['status'=>503]);
        }
        return new \WP_REST_Response(['save_url'=>$url], 200, ['Cache-Control'=>'no-store']);
    }
    return normalize_queue_response($result, $post->ID);
}

add_action('rest_api_init', function () {
    register_rest_route(REST_NAMESPACE, '/posts/(?P<id>\d+)/authorize', [
        'methods' => 'GET',
        'permission_callback' => __NAMESPACE__ . '\\service_permission',
        'callback' => function ($request) {
            return new \WP_REST_Response(['post_id' => (int) $request['id'], 'public' => true], 200, ['Cache-Control' => 'no-store']);
        },
    ]);
    foreach (['status' => 'GET', 'play' => 'POST', 'save-intent' => 'POST'] as $operation => $method) {
        register_rest_route(REST_NAMESPACE, '/posts/(?P<id>\d+)/' . $operation, [
            'methods' => $method,
            'permission_callback' => __NAMESPACE__ . '\\public_permission',
            'callback' => __NAMESPACE__ . '\\proxy',
        ]);
    }
});

add_filter('the_content', function ($content) {
    if (is_admin() || is_feed() || !is_singular('post') || !in_the_loop() || !is_main_query() || !eligible(get_post())) {
        return $content;
    }
    if (using_custom_provider()) {
        $widget = custom_player_markup(get_the_ID());
    } elseif (using_drop_in()) {
        $widget = drop_in_markup(get_the_ID());
    } else {
        $base = rest_url(REST_NAMESPACE . '/posts/' . get_the_ID() . '/');
        // The versioned mount contains transport identity only. Publisher owns all player UI.
        $widget = '<div data-ll-wordpress-player="1" data-status="' . esc_url($base . 'status')
            . '" data-save="' . esc_url($base . 'save-intent') . '" data-play="' . esc_url($base . 'play')
            . '" data-service-origin="' . esc_url(service_url()) . '" data-site-id="' . esc_attr(site_id()) . '"></div>';
    }
    return get_option('ll_publisher_placement', 'above') === 'below' ? $content . $widget : $widget . $content;
}, 20);

add_action('wp_enqueue_scripts', function () {
    if (is_singular('post') && eligible(get_post())) {
        if (using_custom_provider()) {
            wp_enqueue_style('ll-publisher-custom-player', plugins_url('player-custom.css', __FILE__), [], VERSION);
            wp_enqueue_script('ll-publisher-custom-player', plugins_url('player-custom.js', __FILE__), [], VERSION, true);
            return;
        }
        if (using_drop_in()) {
            wp_enqueue_script('ll-publisher-drop-in', plugins_url('player-drop-in.js', __FILE__), [], VERSION, true);
            return;
        }
        // Null suppresses WordPress's ?ver query: compatible UI updates are independent of this plugin version.
        wp_enqueue_script('ll-publisher-player', service_url() . '/publisher/embed/wordpress-v1.js', [], null, true);
    }
});

add_action('add_meta_boxes', function () {
    add_meta_box('ll-publisher-narration', 'Listen Later Publisher', __NAMESPACE__ . '\\editorial_panel', 'post', 'side', 'default', ['__block_editor_compatible_meta_box'=>true]);
});

function save_post($id) {
    if (wp_is_post_revision($id) || wp_is_post_autosave($id) || !current_user_can('edit_post', $id)
        || !isset($_POST['ll_publisher_post_nonce'])
        || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['ll_publisher_post_nonce'])), 'll_publisher_post_save')) {
        return;
    }
    if (isset($_POST['ll_publisher_mode'])) {
        if (is_string($_POST['ll_publisher_mode'])) set_narration_mode($id,wp_unslash($_POST['ll_publisher_mode']));
    } else {
        // Old checkbox forms remain explicit on/off when submitted with their nonce.
        set_narration_mode($id,!empty($_POST['ll_publisher_enabled']) ? 'on' : 'off');
    }
}
add_action('save_post_post', __NAMESPACE__ . '\\save_post');

require_once __DIR__ . '/publisher-admin.php';

require_once __DIR__ . '/publisher-content.php';
require_once __DIR__ . '/publisher-protocol.php';

require_once __DIR__ . '/publisher-connection.php';

require_once __DIR__ . '/publisher-editorial.php';

register_activation_hook(__FILE__, __NAMESPACE__ . '\\initialize_narration_settings');
require_once __DIR__ . '/publisher-custom-provider.php';

require_once __DIR__ . '/publisher-drop-in.php';
