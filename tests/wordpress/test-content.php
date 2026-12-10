<?php
require '/wordpress/wp-load.php';
function content_check($ok,$label){if(!$ok)throw new RuntimeException('CONTENT FAILED: '.$label);}
content_check(function_exists('ListenLaterPublisher\\extract_content'),'wp-v2 extractor exists');
$calls=0;add_shortcode('explode',function(){throw new RuntimeException('Shortcode executed');});
add_filter('the_content',function(){throw new RuntimeException('Front-end content filter executed');});
add_filter('render_block',function(){throw new RuntimeException('Dynamic block rendering executed');});
$no_http=function()use(&$calls){$calls++;throw new RuntimeException('Extraction made an HTTP request');};add_filter('pre_http_request',$no_http);
$cases=get_option('ll_test_content_cases');
foreach($cases as $case){
 $post=new WP_Post((object)['ID'=>0,'post_title'=>$case['title'],'post_content'=>$case['html']]);
 $result=ListenLaterPublisher\extract_content($post);
 if(isset($case['error']))content_check(is_wp_error($result)&&$result->get_error_code()===$case['error'],$case['name'].' expected '.$case['error']);
 else {content_check(!is_wp_error($result),$case['name'].' unexpectedly rejected');content_check($result===['text'=>$case['text'],'policy'=>'wp-v2'],$case['name'].' got '.wp_json_encode($result));}
}
content_check(is_wp_error(ListenLaterPublisher\article_text(new WP_Post((object)['post_title'=>'Legacy','post_content'=>'<table><tr><td>still rejected</td></tr></table>']))),'legacy protocol 1 still rejects tables');
foreach([null,'',' ','0','&lt;b&gt;Ada &amp; Bob&lt;/b&gt;'] as $value){$expected=$value===null||trim($value)===''?null:($value==='0'?'0':'Ada & Bob');content_check(ListenLaterPublisher\metadata_text($value)===$expected,'optional metadata distinguishes blank/null/zero');}
foreach(['0000-00-00 00:00:00','2026-02-30 12:00:00','2026-01-01','0','',null] as $value)content_check(ListenLaterPublisher\source_publication_time($value)===null,'invalid/missing GMT stays absent');
content_check(ListenLaterPublisher\source_publication_time('2024-02-29 13:14:15')==='2024-02-29T13:14:15Z','valid leap-day UTC time');
wp_set_current_user(1);delete_option(ListenLaterPublisher\PAIR_BOUND);
define('LL_PUBLISHER_PROTOCOL',2);define('LL_PUBLISHER_SOURCE_EPOCH',1);
update_option('ll_publisher_service_url','https://content.example.test');update_option('ll_publisher_site_id','content-fixture');update_option(ListenLaterPublisher\CREDENTIAL_OPTION,str_repeat('s',43));update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',untrailingslashit(home_url()));
update_option('blogname','&lt;b&gt;Publication &amp; One&lt;/b&gt;');wp_update_user(['ID'=>1,'display_name'=>'&lt;i&gt;Ada &amp; Bob&lt;/i&gt;']);
$id=wp_insert_post(['post_title'=>'Title &amp; One','post_content'=>'<p>Before.</p><table><tr><td>Never narrated</td></tr></table><p>After.</p>','post_status'=>'publish','post_author'=>1,'post_date'=>'2026-09-01 10:11:12','post_date_gmt'=>'2026-09-01 10:11:12','post_name'=>'original-content']);update_post_meta($id,'_ll_publisher_enabled','1');
// A controlled permalink filter simulates entity-encoded query metadata without executing body filters.
add_filter('post_link',function($url){return $url.'?a=1&amp;b=2';});
$old=ListenLaterPublisher\source_snapshot($id);content_check(!is_wp_error($old),'old snapshot');$s=$old['source'];
content_check($s['extraction_policy']==='wp-v2'&&$s['text']==="Title & One\n\nBefore.\n\nAfter.",'snapshot uses wp-v2');
content_check($s['author']==='Ada & Bob'&&$s['publication_name']==='Publication & One'&&$s['title']==='Title & One','normalized metadata');
content_check($s['source_published_at']==='2026-09-01T10:11:12Z'&&str_ends_with($s['article_url'],'?a=1&b=2'),'UTC publication and decoded URL');
content_check(ListenLaterPublisher\source_snapshot($id)===$old,'exact snapshot replay');
wp_update_user(['ID'=>1,'display_name'=>'Second writer']);update_option('blogname','Second publication');wp_update_post(['ID'=>$id,'post_name'=>'new-content','post_date_gmt'=>'2026-09-02 11:12:13','post_title'=>'Second title']);
$new=ListenLaterPublisher\source_snapshot($id);content_check($new['source_sequence']===$old['source_sequence']+1&&$new['source']['source_digest']!==$s['source_digest'],'metadata edit advances source identity');
content_check($new['source']['author']==='Second writer'&&$new['source']['publication_name']==='Second publication'&&$new['source']['source_published_at']==='2026-09-02T11:12:13Z'&&str_contains($new['source']['article_url'],'new-content'),'new metadata captured');
// Bypass WordPress author/date defaults to represent imported records with genuinely missing values.
global $wpdb;$wpdb->update($wpdb->posts,['post_author'=>0,'post_date_gmt'=>'0000-00-00 00:00:00'],['ID'=>$id]);clean_post_cache($id);update_option('blogname','');
$missing=ListenLaterPublisher\source_snapshot($id);content_check($missing['source']['author']===null&&$missing['source']['publication_name']===null&&$missing['source']['source_published_at']===null,'missing metadata never borrows current editor or time');
content_check($calls===0,'extraction/snapshot creates no network work');
remove_filter('pre_http_request',$no_http);
$proxy_calls=[];$proxy_transport=function($pre,$args,$url)use(&$proxy_calls){$proxy_calls[]=$url;$body=str_ends_with($url,'/protocol')?['protocol'=>2,'source_epoch'=>1]:['state'=>'idle','save_available'=>true];return ['headers'=>[],'body'=>wp_json_encode($body),'response'=>['code'=>200,'message'=>'OK'],'cookies'=>[]];};add_filter('pre_http_request',$proxy_transport,10,3);
$request=new WP_REST_Request('GET','/listenlater-publisher/v1/posts/'.$id.'/status');$response=rest_do_request($request);
content_check($response->get_status()===200&&$response->get_data()['state']==='idle','public protocol 2 proxy must use wp-v2 without legacy table rejection');
content_check(count($proxy_calls)===2,'protocol negotiation and status only');remove_filter('pre_http_request',$proxy_transport,10);
echo 'CONTENT_SNAPSHOTS='.wp_json_encode(['home'=>untrailingslashit(home_url()),'old'=>$old,'new'=>$new,'missing'=>$missing])."\n";
echo 'PASS content corpus: '.count($cases)." exact cases; protocol-1 compatibility, pure extraction, metadata normalization/time/absence and ordered snapshots\n";
