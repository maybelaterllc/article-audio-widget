<?php
require '/wordpress/wp-load.php';
function life_check($ok,$label){if(!$ok)throw new RuntimeException('LIFECYCLE FAILED: '.$label);}
function life_render($id){
 global $wp_query,$wp_the_query;$old=$wp_query;$main=$wp_the_query;
 $wp_query=$wp_the_query=new WP_Query(['p'=>$id,'post_type'=>'post']);$html='';
 while(have_posts()){the_post();$html=apply_filters('the_content',get_the_content());}
 $wp_query=$old;$wp_the_query=$main;wp_reset_postdata();return $html;
}
wp_set_current_user(1);delete_option(ListenLaterPublisher\PAIR_BOUND);
define('LL_PUBLISHER_PROTOCOL',2);define('LL_PUBLISHER_SOURCE_EPOCH',1);
update_option('ll_publisher_service_url','https://lifecycle.example.test');update_option('ll_publisher_site_id','lifecycle-fixture');update_option(ListenLaterPublisher\CREDENTIAL_OPTION,str_repeat('s',43));
update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',untrailingslashit(home_url()));update_option('ll_publisher_default_enabled','1');
$http=0;add_filter('pre_http_request',function()use(&$http){$http++;throw new RuntimeException('Lifecycle performed network work');});
add_shortcode('secret',function(){throw new RuntimeException('Protected shortcode executed');});
$export=['environment'=>['wordpress'=>$wp_version,'php'=>PHP_VERSION,'theme'=>wp_get_theme()->get('Name'),'theme_version'=>wp_get_theme()->get('Version'),'active_plugins'=>get_option('active_plugins')],'home'=>untrailingslashit(home_url()),'cases'=>[]];
foreach(['draft'=>'private','private'=>'private','password'=>'private','trash'=>'deleted','delete'=>'deleted','post_off'=>'disabled','site_off'=>'disabled','disconnect'=>'disabled','restricted'=>'private','invalid_adapter'=>'private','adapter_failure'=>'private'] as $case=>$visibility){
 $id=wp_insert_post(['post_title'=>'Public title','post_content'=>'<p>Public body.</p>','post_status'=>'publish','post_author'=>1]);
 $old=ListenLaterPublisher\source_snapshot($id);life_check(!is_wp_error($old),$case.' initial public snapshot');
 // Save the same endpoint URLs that an already-cached widget would use.
 $html=life_render($id);life_check(substr_count($html,'data-ll-wordpress-player="1"')===1,'eligible central player mount rendered');
 $routes=[];foreach(['status'=>'status','play'=>'play','save-intent'=>'save'] as $op=>$attribute){
  life_check(preg_match('/data-'.$attribute.'="([^"]+)"/',$html,$matches)===1,'cached widget endpoint');
  $url=html_entity_decode($matches[1]);$path=wp_parse_url($url,PHP_URL_PATH);$routes[$op]=substr($path,strpos($path,'/listenlater-publisher/'));
 }
 wp_update_post(['ID'=>$id,'post_title'=>'PROTECTED TITLE','post_content'=>'[secret]PROTECTED BODY[/secret]']);
 $restriction=null;
 if(in_array($case,['draft','private'],true))wp_update_post(['ID'=>$id,'post_status'=>$case]);
 elseif($case==='password')wp_update_post(['ID'=>$id,'post_password'=>'secret-password']);
 elseif($case==='trash')wp_trash_post($id);
 elseif($case==='delete')wp_delete_post($id,true);
 elseif($case==='post_off')ListenLaterPublisher\set_narration_mode($id,'off');
 elseif($case==='site_off')update_option('ll_publisher_default_enabled','0');
 elseif($case==='disconnect')update_option('ll_publisher_connected','0');
 else {$restriction=function()use($case){if($case==='adapter_failure')throw new RuntimeException('PRIVATE ADAPTER FAILURE');return $case==='restricted'?false:new WP_Error('restricted','PRIVATE ADAPTER DETAILS');};add_filter('ll_publisher_content_is_public',$restriction);}
 $withdrawn=ListenLaterPublisher\source_snapshot($id);
 life_check(!is_wp_error($withdrawn),$case.' must produce ordered withdrawal without parsing protected/unsupported content');
 life_check($withdrawn['source']['visibility']===$visibility&&$withdrawn['source_sequence']===$old['source_sequence']+1,$case.' ordered visibility');
 life_check(array_keys($withdrawn['source'])===['cms_id','visibility','source_digest'],$case.' tombstone contains no metadata or text');
 life_check(ListenLaterPublisher\source_snapshot($id)===$withdrawn,$case.' repeated withdrawal stable');
 foreach($routes as $op=>$route){$request=new WP_REST_Request($op==='status'?'GET':'POST',$route);$request->set_header('Origin',ListenLaterPublisher\site_origin());$request->set_header('X-LL-Intent',$op);$response=rest_do_request($request);life_check($response->get_status()===403,$case.' cached '.$op.' denied exactly 403');life_check(!str_contains(wp_json_encode($response->get_data()),'PROTECTED')&&!str_contains(wp_json_encode($response->get_data()),'PRIVATE ADAPTER'),$case.' safe public error');}
 $request=new WP_REST_Request('GET','/listenlater-publisher/v1/posts/'.$id.'/snapshot');life_check(rest_do_request($request)->get_status()===403,'anonymous snapshot denied');$request->set_header('Authorization','Bearer '.str_repeat('s',43));$response=rest_do_request($request);life_check($response->get_status()===200&&$response->get_data()===$withdrawn,'authenticated tombstone available');
 $export['cases'][$case]=['old'=>$old,'withdrawn'=>$withdrawn];
 if($restriction)remove_filter('ll_publisher_content_is_public',$restriction);
 update_option('ll_publisher_connected','1');update_option('ll_publisher_default_enabled','1');
 if($case!=='delete'){wp_update_post(['ID'=>$id,'post_title'=>'Restored title','post_content'=>'<p>Restored body.</p>','post_status'=>'publish','post_password'=>'']);ListenLaterPublisher\set_narration_mode($id,'inherit');$restored=ListenLaterPublisher\source_snapshot($id);life_check($restored['source']['visibility']==='public'&&$restored['source_sequence']===$withdrawn['source_sequence']+1,$case.' restoration advances sequence');$export['cases'][$case]['restored']=$restored;}
}
$id=wp_insert_post(['post_title'=>'Editable','post_content'=>'<p>Text.</p>','post_status'=>'publish','post_author'=>1,'post_name'=>'before']);
$before=ListenLaterPublisher\source_snapshot($id);wp_update_post(['ID'=>$id,'post_name'=>'after']);wp_update_user(['ID'=>1,'display_name'=>'Updated byline']);$after=ListenLaterPublisher\source_snapshot($id);life_check($after['source_sequence']===$before['source_sequence']+1&&$after['source']['author']==='Updated byline'&&$after['source']['article_url']!==$before['source']['article_url'],'permalink/byline update ordered');
$export['unseen_deleted']=ListenLaterPublisher\source_snapshot(999999);life_check($export['unseen_deleted']['source']['visibility']==='deleted','unseen deleted post produces tombstone');
// Reconnection restarts ordering under the new epoch; older in-flight work cannot allocate there.
update_option(ListenLaterPublisher\PAIR_BOUND,['home_url'=>untrailingslashit(home_url()),'connection_epoch'=>2]);$reconnected=ListenLaterPublisher\source_snapshot($id);life_check($reconnected['source_epoch']===2&&$reconnected['source_sequence']===1,'new connection epoch');
$epoch_race=function($url){update_option(ListenLaterPublisher\PAIR_BOUND,['home_url'=>untrailingslashit(home_url()),'connection_epoch'=>3]);return $url;};add_filter('post_link',$epoch_race);$race=ListenLaterPublisher\source_snapshot($id);remove_filter('post_link',$epoch_race);life_check(is_wp_error($race)&&$race->get_error_code()==='source_changed','epoch change during snapshot fails closed');
$visibility_race=function($url)use($id){wp_update_post(['ID'=>$id,'post_status'=>'private']);return $url;};add_filter('post_link',$visibility_race);$race=ListenLaterPublisher\source_snapshot($id);remove_filter('post_link',$visibility_race);life_check(is_wp_error($race)&&$race->get_error_code()==='source_changed','withdrawal during metadata extraction rejected');
$final=ListenLaterPublisher\source_snapshot($id);life_check($final['source']['visibility']==='private'&&$final['source_epoch']===3&&$final['source_sequence']===1,'only stable new epoch snapshot allocated');
$export['reconnection']=['before'=>$before,'after'=>$after,'reconnected'=>$reconnected,'withdrawn'=>$final];
life_check($http===0,'lifecycle neither generates nor sends callbacks');
echo 'LIFECYCLE_SNAPSHOTS='.wp_json_encode($export)."\n";
echo "PASS WordPress lifecycle: eleven withdrawals, cached REST endpoints exactly 403, authenticated content-free tombstones, restore/order, metadata, reconnect and extraction races; no network\n";
