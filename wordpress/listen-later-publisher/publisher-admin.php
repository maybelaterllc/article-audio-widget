<?php
namespace ListenLaterPublisher;

defined('ABSPATH') || exit;

function connection_permission($request) {
    $credential = site_credential();
    if (!transport_configured() || !hash_equals('Bearer ' . $credential, (string) $request->get_header('authorization'))) {
        return new \WP_Error('forbidden', 'Server authorization required.', ['status' => 403]);
    }
    return true;
}

add_action('rest_api_init', function () {
    register_rest_route(REST_NAMESPACE, '/connection-proof', [
        'methods' => 'GET',
        'permission_callback' => __NAMESPACE__ . '\\connection_permission',
        'callback' => function () {
            return new \WP_REST_Response([
                'protocol' => 1,
                'site_url' => untrailingslashit(home_url()),
                'site_name' => get_bloginfo('name'),
            ], 200, ['Cache-Control' => 'no-store']);
        },
    ]);
});

function save_connection_settings($input) {
    $url = validate_service_origin(isset($input['service_url']) ? (string) $input['service_url'] : '');
    if (is_wp_error($url)) {
        return $url;
    }
    $new_site_id = isset($input['site_id']) ? trim((string) $input['site_id']) : '';
    if (!valid_site_id($new_site_id)) {
        return new \WP_Error('site_id', 'Site ID must be a lowercase slug.');
    }
    $old_credential = site_credential();
    $submitted_credential = isset($input['site_credential']) ? trim((string) $input['site_credential']) : '';
    $new_credential = $submitted_credential === '' ? $old_credential : $submitted_credential;
    if (!valid_credential($new_credential)) {
        return new \WP_Error('credential', 'Enter the credential supplied for this website.');
    }
    $changed = service_url() !== $url || site_id() !== $new_site_id || $old_credential !== $new_credential;
    update_option('ll_publisher_service_url', $url, false);
    update_option('ll_publisher_site_id', $new_site_id, false);
    update_option(CREDENTIAL_OPTION, $new_credential, false);
    if ($changed) {
        delete_option('ll_publisher_connected');
        delete_option('ll_publisher_connected_site');
    }
    return true;
}

function connect_site() {
    if (!transport_configured()) {
        return new \WP_Error('configuration', 'Save valid service settings before connecting.');
    }
    $site = untrailingslashit(home_url());
    if (protocol_two()) {
        $bound=get_option('ll_publisher_pair_bound', []);
        if ($bound) {
            $status=pairing_remote('status',['installation_id'=>$bound['installation_id'],'home_url'=>$site],site_credential());
            if (is_wp_error($status) || $status['code'] !== 200 || $status['invalid_json']) {
                return pairing_result_error('check_connection', $status, 'upstream_rejection');
            }
            $state = $status['data']['state'] ?? '';
            if (($status['data']['connection_epoch'] ?? null) !== source_epoch()
                || !in_array($state, ['connected', 'preparing_storage', 'needs_attention'], true)) {
                return pairing_result_error('check_connection', $status, 'response_validation');
            }
            if ($state !== 'connected') {
                return new \WP_Error('configuration','Connection or storage is not ready. Check this website in your Listen Later Publisher account.');
            }
        }
        $proof = negotiate_protocol();
        if (is_wp_error($proof)) return $proof;
        if ($bound) {
            $bound['state'] = 'connected';
            update_option(PAIR_BOUND, $bound, false);
        }
        update_option('ll_publisher_connected_site', $site, false);
        update_option('ll_publisher_connected', '1', false);
        return true;
    }
    $result = service_post('connect', ['site_url' => $site]);
    if (is_wp_error($result)) {
        return $result;
    }
    $data = $result['data'];
    if ($result['code'] !== 200 || ($data['connected'] ?? null) !== true || ($data['site_url'] ?? '') !== $site) {
        return new \WP_Error('verification', 'The narration service could not verify this website. Check the connection settings and try again.');
    }
    update_option('ll_publisher_connected_site', $site, false);
    update_option('ll_publisher_connected', '1', false);
    return true;
}

function disconnect_site() {
    delete_option('ll_publisher_connected');
        delete_option('ll_publisher_connected_site');
    if (!transport_configured()) {
        return new \WP_Error('disconnect', 'The website was disconnected locally. No valid remote connection was available to revoke.');
    }
    if (protocol_two()) return new \WP_Error('disconnect', 'Website disconnected locally. Remote revocation is not confirmed. Sign in to your Listen Later Publisher account and disconnect this website there.', ['status'=>503]);
    $result = service_post('disconnect', (object) []);
    if (is_wp_error($result)) {
        return new \WP_Error('disconnect', 'The website was disconnected locally, but the narration service could not be reached. Ask the operator to verify remote revocation.');
    }
    if ($result['code'] !== 200 || ($result['data']['connected'] ?? null) !== false) {
        return new \WP_Error('disconnect', 'The website was disconnected locally, but the narration service did not confirm remote revocation. Ask the operator to verify it.');
    }
    return true;
}

function publisher_action($input) {
    if (!current_user_can('manage_options') || !isset($input['_wpnonce']) || !is_string($input['_wpnonce'])
        || !wp_verify_nonce($input['_wpnonce'], 'll_publisher_settings')) {
        return new \WP_Error('forbidden', 'Sign in as a WordPress administrator and reload this page.');
    }
    $operation = $input['operation'] ?? '';
    if ($operation === 'voice') {
        $voice = $input['voice'] ?? null;
        if (!using_drop_in() || !is_string($voice) || !isset(ECONOMY_VOICES[$voice])) {
            return new \WP_Error('voice', 'Choose an available Economy voice.');
        }
        update_option('ll_publisher_drop_in_voice', $voice, false);
        return true;
    }
    if ($operation === 'provider') return save_provider_settings($input);
    if (using_custom_provider() && in_array($operation, ['pair_code', 'pair_retry', 'pair_new_site', 'save_connection', 'connect', 'disconnect'], true)) {
        return new \WP_Error('provider', 'These connection controls are for Listen Later.');
    }
    if (in_array($operation, ['pair_code','pair_retry','pair_new_site'], true)) return pairing_submit($input);
    if ($operation === 'save_connection') {
        if (pairing_configured()) return pairing_error();
        return save_connection_settings($input);
    }
    if ($operation === 'connect') {
        return connect_site();
    }
    if ($operation === 'disconnect') {
        return disconnect_site();
    }
    if ($operation === 'activation') {
        if (!in_array($input['default_enabled'] ?? null,['0','1'],true)) return new \WP_Error('activation','Choose an explicit site default.');
        update_option('ll_publisher_default_enabled',$input['default_enabled'],false);
        return true;
    }
    if ($operation === 'placement') {
        if (!in_array($input['placement'] ?? '', ['above', 'below'], true)) {
            return new \WP_Error('placement', 'Choose above or below the article.');
        }
        update_option('ll_publisher_placement', $input['placement'], false);
        return true;
    }
    if ($operation === 'article') {
        $id = isset($input['post_id']) && is_scalar($input['post_id']) ? absint($input['post_id']) : 0;
        $post = get_post($id);
        if (!$post || $post->post_type !== 'post' || !current_user_can('edit_post', $id)
            || (array_key_exists('mode',$input) ? !in_array($input['mode'],['inherit','on','off'],true) : !in_array($input['enabled'] ?? null,['0','1'],true))) {
            return new \WP_Error('article', 'This article could not be updated. Reload the page and try again.');
        }
        $mode=$input['mode'] ?? ($input['enabled']==='1'?'on':'off');
        set_narration_mode($id,$mode);
        return true;
    }
    return new \WP_Error('action', 'Choose a valid publisher action.');
}

add_action('admin_post_ll_publisher_settings', function () {
    $input = wp_unslash($_POST);
    $result = publisher_action($input);
    if (is_wp_error($result)) {
        set_transient('ll_publisher_error_' . get_current_user_id(), $result->get_error_message(), 60);
    }
    $operation = isset($input['operation']) ? sanitize_key($input['operation']) : '';
    $notice = is_wp_error($result) ? 'error' : (in_array($operation, ['save_connection', 'connect', 'disconnect', 'placement', 'activation', 'article', 'provider', 'voice'], true) ? $operation : 'saved');
    wp_safe_redirect(add_query_arg(['page' => 'listen-later-publisher', 'll_notice' => $notice], admin_url('options-general.php')));
    exit;
});

function publisher_form($operation, $body) {
    echo '<form method="post" action="' . esc_url(admin_url('admin-post.php')) . '">';
    wp_nonce_field('ll_publisher_settings');
    echo '<input type="hidden" name="action" value="ll_publisher_settings"><input type="hidden" name="operation" value="'
        . esc_attr($operation) . '">' . $body . '</form>';
}

function publisher_page() {
    if (!current_user_can('manage_options')) {
        return;
    }
    $connected = configured();
    echo '<div class="wrap ll-publisher"><h1>Listen Later Publisher</h1><p>Add on-demand narration to selected public WordPress articles.</p>';
    $messages = [
        'pair_code' => 'Website verified. Check storage status in your Listen Later Publisher account.',
        'pair_retry' => 'Website verification recovered. Check storage status in your Listen Later Publisher account.',
        'save_connection' => 'Connection settings saved. Connect this site after the service is ready.',
        'connect' => 'Website connected and verified.',
        'disconnect' => 'Website disconnected locally and remotely.',
        'placement' => 'Player placement saved.',
        'activation' => 'Site narration default saved.',
        'article' => 'Article narration setting saved.',
        'provider' => 'Audio backend saved.',
        'voice' => 'Economy voice saved.',
    ];
    $notice = isset($_GET['ll_notice']) && is_string($_GET['ll_notice']) ? sanitize_key($_GET['ll_notice']) : '';
    $error = get_transient('ll_publisher_error_' . get_current_user_id());
    if ($notice === 'error' && $error) {
        delete_transient('ll_publisher_error_' . get_current_user_id());
        echo '<div class="notice notice-error" role="alert"><p>' . esc_html($error) . '</p></div>';
    } elseif (isset($messages[$notice])) {
        echo '<div class="notice notice-success" role="status"><p>' . esc_html($messages[$notice]) . '</p></div>';
    }

    if (using_drop_in()) {
        $current = drop_in_voice();
        echo '<section class="card"><h2>Narration voice</h2>';
        $body = '<p><label for="ll-voice">Economy voice</label><br><select id="ll-voice" name="voice">';
        foreach (ECONOMY_VOICES as $id => $label) {
            $body .= '<option value="' . esc_attr($id) . '"' . selected($current, $id, false) . '>'
                . esc_html($label) . '</option>';
        }
        $body .= '</select></p><p>New recordings use this voice. Existing audio keeps its original voice.</p>'
            . '<button class="button button-primary" type="submit">Save voice</button>';
        publisher_form('voice', $body);
        echo '</section>';
    }
    custom_provider_panel();
    pairing_panel();
    if (!using_custom_provider() && !pairing_configured()) {
    echo '<section class="card"><h2>Connection settings</h2><p><strong>' . ($connected ? 'Connected' : 'Not connected') . '</strong></p>';
    $settings = '<p><label for="ll-service-url">Service URL</label><br><input class="regular-text" id="ll-service-url" name="service_url" type="url" required value="'
        . esc_attr(service_url()) . '" placeholder="https://narration.example.com"></p>';
    $settings .= '<p><label for="ll-site-id">Site ID</label><br><input class="regular-text" id="ll-site-id" name="site_id" type="text" required pattern="[a-z0-9][a-z0-9-]{2,62}" minlength="3" maxlength="63" value="'
        . esc_attr(site_id()) . '"></p>';
    $settings .= '<p><label for="ll-site-credential">Site credential</label><br><input class="regular-text" id="ll-site-credential" name="site_credential" type="password" maxlength="128" pattern="[A-Za-z0-9_-]{32,128}" autocomplete="new-password" value="" placeholder="Leave blank to keep the saved credential"></p>';
    $settings .= '<p class="description">The credential is stored server-side and is never shown again.</p><button class="button button-primary" type="submit">Save connection settings</button>';
    publisher_form('save_connection', $settings);
    if (transport_configured() && !$connected) {
        echo '<p>Saving credentials enables the authenticated connection proof. Connecting also verifies the registered service.</p>';
        publisher_form('connect', '<button class="button button-primary" type="submit">Connect to Listen Later Publisher</button>');
    } elseif ($connected) {
        publisher_form('connect', '<button class="button" type="submit">Check connection</button>');
        echo '<details><summary>Disconnect website</summary><p>This immediately hides the widget and blocks new public narration work. Audio objects are not deleted.</p>';
        publisher_form('disconnect', '<button class="button" type="submit">Disconnect website</button>');
        echo '</details>';
    }
    echo '</section>';
    }

    echo '<section class="card"><h2>Automatic player</h2><p>When on, add the player to public posts that use the site default. Individual posts can opt out. This does not prepare audio until someone plays or saves an article.</p>';
    $defaultSelect='<label>Site narration default <select name="default_enabled">';
    foreach(['0'=>'Off','1'=>'On'] as $value=>$label)$defaultSelect.='<option value="'.$value.'" '.selected(get_option('ll_publisher_default_enabled','0'),(string)$value,false).'>'.$label.'</option>';
    publisher_form('activation',$defaultSelect.'</select></label> <button class="button button-primary">Save site default</button>');
    echo '</section>';

    echo '<section class="card"><h2>Player placement</h2>';
    $select = '<label for="ll-placement">Player placement</label> <select id="ll-placement" name="placement">';
    foreach (['above' => 'Above article', 'below' => 'Below article'] as $value => $label) {
        $select .= '<option value="' . esc_attr($value) . '" ' . selected(get_option('ll_publisher_placement', 'above'), $value, false) . '>' . esc_html($label) . '</option>';
    }
    publisher_form('placement', $select . '</select> <button class="button button-primary" type="submit">Save placement</button>');
    echo '<p>Audio is prepared when someone first plays or saves the article. Page views, status checks, and article edits do not create or replace audio.</p></section>';

    echo '<section class="card"><h2>Article settings</h2><p>Posts can use the site default or explicitly turn narration on or off. Only enabled public posts can show the widget.</p>';
    $page = isset($_GET['ll_page']) && is_scalar($_GET['ll_page']) ? max(1, absint($_GET['ll_page'])) : 1;
    $query = new \WP_Query(['post_type' => 'post', 'post_status' => ['publish', 'draft', 'pending', 'private', 'future'], 'posts_per_page' => 20, 'paged' => $page, 'orderby' => 'ID', 'order' => 'DESC']);
    if (!$query->posts) {
        echo '<p>No articles to display.</p>';
    }
    foreach ($query->posts as $post) {
        $enabled = narration_enabled($post->ID);
        $public = $post->post_status === 'publish' && $post->post_password === '';
        $status = !$public ? 'Not public' : ($enabled ? ($connected ? 'Narration enabled' : 'Enabled, waiting for connection') : 'Narration disabled');
        echo '<article class="ll-article"><h3>' . esc_html($post->post_title ?: '(Untitled)') . '</h3><p>' . esc_html($status) . '</p><div class="ll-article-actions">';
        if (current_user_can('edit_post', $post->ID)) {
            publisher_form('article', '<input type="hidden" name="post_id" value="' . (int) $post->ID . '">'.narration_select($post->ID,'mode').' <button class="button" type="submit">Save narration setting</button>');
            echo '<a href="' . esc_url(get_edit_post_link($post->ID)) . '">Edit article</a>';
        }
        if ($public) {
            echo '<a href="' . esc_url(get_permalink($post)) . '">View article</a>';
        }
        echo '</div></article>';
    }
    if ($query->max_num_pages > 1) {
        echo '<nav aria-label="Article pages">' . paginate_links([
            'base' => add_query_arg('ll_page', '%#%', admin_url('options-general.php?page=listen-later-publisher')),
            'current' => $page,
            'total' => $query->max_num_pages,
        ]) . '</nav>';
    }
    echo '</section></div>';
}

add_action('admin_menu', function () {
    add_options_page('Listen Later Publisher', 'Listen Later Publisher', 'manage_options', 'listen-later-publisher', __NAMESPACE__ . '\\publisher_page');
});

add_action('admin_enqueue_scripts', function ($hook) {
    if ($hook === 'settings_page_listen-later-publisher') {
        wp_enqueue_style('ll-publisher-admin', plugins_url('publisher-admin.css', __FILE__), [], VERSION);
    }
});
