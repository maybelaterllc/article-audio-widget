<?php
require '/wordpress/wp-load.php';
function player_check($ok,$label){if(!$ok)throw new RuntimeException('PLAYER MARKUP FAILED: '.$label);}
$service = 'https://player.fixture.test';
update_option('ll_publisher_service_url',$service);update_option('ll_publisher_site_id','player-fixture');update_option(ListenLaterPublisher\CREDENTIAL_OPTION,str_repeat('s',43));update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',untrailingslashit(home_url()));update_option('ll_publisher_default_enabled','1');
add_filter('pre_http_request',function(){throw new RuntimeException('Rendering player caused network work');});
$html='';$ids=[];global $wp_query,$wp_the_query;
foreach(['Public sample article','Another public article'] as $title){
 $id=wp_insert_post(['post_title'=>$title,'post_content'=>'<p>This public article demonstrates the Listen Later narration player.</p>','post_status'=>'publish','post_author'=>1]);$ids[]=$id;
 $wp_query=$wp_the_query=new WP_Query(['p'=>$id,'post_type'=>'post']);
 while(have_posts()){the_post();$html.=apply_filters('the_content',get_the_content());}
}
$dom=new DOMDocument();@$dom->loadHTML($html);$xp=new DOMXPath($dom);
$mounts=$xp->query('//div[@data-ll-wordpress-player="1"]');
player_check($mounts->length===2,'two public articles emit versioned WordPress mounts');
foreach($mounts as $index=>$mount){
 player_check(!$mount->hasChildNodes(),'plugin owns no player markup or copy');
 player_check($mount->getAttribute('data-service-origin')===$service,'mount binds the configured service origin');
 player_check($mount->getAttribute('data-site-id')==='player-fixture','public site identifier is retained');
 foreach(['status'=>'status','play'=>'play','save'=>'save-intent'] as $attribute=>$operation){
  player_check($mount->getAttribute('data-'.$attribute)===rest_url(ListenLaterPublisher\REST_NAMESPACE.'/posts/'.$ids[$index].'/'.$operation),'same-origin WordPress '.$operation.' transport is retained');
 }
}
player_check($xp->query('//*[@data-ll-player] | //audio | //button | //script | //link')->length===0,'no legacy controller, controls, scripts or styles embedded in article markup');
player_check(!str_contains($html,'Save this article')&&!str_contains($html,'No account needed')&&!str_contains($html,'Powered by Listen Later'),'visible player copy is centrally owned');
player_check(!str_contains($html,str_repeat('s',43)),'no credential in mount markup');
do_action('wp_enqueue_scripts');
$script=wp_scripts()->registered['ll-publisher-player']??null;
player_check($script!==null&&$script->src===$service.'/publisher/embed/wordpress-v1.js','public player script loads from Publisher');
player_check($script->ver===null,'central compatible script does not inherit a WordPress/plugin version cache key');
player_check((wp_scripts()->get_data('ll-publisher-player','group')??0)===1,'remote classic script loads in the footer');
player_check(!wp_style_is('ll-publisher-player','enqueued'),'plugin enqueues no bundled public player stylesheet');
ob_start();wp_print_scripts('ll-publisher-player');$script_html=ob_get_clean();
player_check(str_contains($script_html,$service.'/publisher/embed/wordpress-v1.js'),'rendered script points at central contract');
player_check(!str_contains($script_html,'?ver=')&&!str_contains($script_html,'/plugins/listen-later-publisher/player.'),'rendered script has no plugin-version key or local public asset');
// Remote assets never change the native public-content boundary.
foreach(['private','draft','pending','trash'] as $status){
 $post=get_post($ids[0]);$post->post_status=$status;
 player_check(!ListenLaterPublisher\eligible($post),'nonpublic '.$status.' cannot authorize a mount');
}
$post=get_post($ids[0]);$post->post_password='secret';player_check(!ListenLaterPublisher\eligible($post),'password-protected article cannot authorize a mount');
$post=get_post($ids[0]);$post->post_type='page';player_check(!ListenLaterPublisher\eligible($post),'unsupported post type cannot authorize a mount');
$veto=function(){return false;};add_filter('ll_publisher_content_is_public',$veto);player_check(!ListenLaterPublisher\eligible(get_post($ids[0])),'reviewed public-content adapter still vetoes the mount');remove_filter('ll_publisher_content_is_public',$veto);
echo 'PLAYER_MARKUP='.wp_json_encode(['home'=>untrailingslashit(home_url()),'html'=>$html,'script'=>$script->src,'environment'=>['wordpress'=>$wp_version,'php'=>PHP_VERSION,'theme'=>wp_get_theme()->get('Name'),'theme_version'=>wp_get_theme()->get('Version')]])."\n";
echo "PASS real WordPress player markup: two empty versioned mounts, centrally served script, retained public-content and same-origin proxy boundaries, no credential/rendering network work\n";
