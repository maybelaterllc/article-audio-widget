<?php
require_once '/wordpress/wp-load.php';
$diagnosticFile = tempnam(sys_get_temp_dir(), 'publisher-pairing-');
$previousLog = ini_set('error_log', $diagnosticFile);
function pairing_check($ok,$message){if(!$ok)throw new RuntimeException('PAIRING FAILED: '.$message);}
function pairing_reply($code,$data){return ['headers'=>[],'body'=>wp_json_encode($data),'response'=>['code'=>$code,'message'=>'fixture'],'cookies'=>[]];}
if(!defined('LL_PUBLISHER_CONNECTION_ORIGIN'))define('LL_PUBLISHER_CONNECTION_ORIGIN','https://pairing.example.test');
delete_option('ll_publisher_connected');delete_option('ll_publisher_connected_site');delete_option(ListenLaterPublisher\PAIR_PENDING);delete_option(ListenLaterPublisher\PAIR_BOUND);
wp_set_current_user(1);$code=ListenLaterPublisher\pairing_token();$nonce=wp_create_nonce('ll_publisher_settings');
$input=['operation'=>'pair_code','_wpnonce'=>$nonce,'connection_code'=>$code];$calls=0;$accepted=false;$proofs=0;
$transport=function($pre,$args,$url)use(&$calls,&$accepted,&$proofs){
 $calls++;pairing_check(str_starts_with($url,LL_PUBLISHER_CONNECTION_ORIGIN.'/publisher-connection/'),'fixed destination');
 pairing_check($args['redirection']===0&&$args['limit_response_size']===4096,'bounded no redirects');
 $pending=get_option(ListenLaterPublisher\PAIR_PENDING,[]);pairing_check((bool)$pending,'candidate persisted before HTTP');
 if(str_ends_with($url,'/redeem')){
  $body=json_decode($args['body'],true);pairing_check($body['credential']===$pending['credential']&&$body['enrollment_version']===2&&$body['editorial_credential']===$pending['editorial_credential']&&$body['credential']!==$body['editorial_credential'],'stable distinct credential pair');
  $request=new WP_REST_Request('POST','/listenlater-publisher/v1/connection-proof');$request->set_header('Content-Type','application/json');$request->set_body(wp_json_encode(array_intersect_key($pending,array_flip(['home_url','installation_id','request_id']))));
  pairing_check(ListenLaterPublisher\pairing_proof($request) instanceof WP_Error,'anonymous proof rejected');
  $request->set_header('Authorization','Bearer '.$pending['proof_secret']);$proof=ListenLaterPublisher\pairing_proof($request);pairing_check($proof instanceof WP_REST_Response&&$proof->get_status()===200,'proof authenticates pending identity');$proofs++;
  $request->set_body(wp_json_encode(['home_url'=>$pending['home_url'],'installation_id'=>$pending['installation_id'],'request_id'=>wp_generate_uuid4()]));pairing_check(is_wp_error(ListenLaterPublisher\pairing_proof($request)),'wrong request rejected');
  $accepted=true;return new WP_Error('lost','Simulated lost acknowledgement');
 }
 pairing_check(($args['headers']['X-LL-Admin-Authorization']??'')==='Bearer '.$pending['editorial_credential'],'status authenticates both roles');
 if(!$accepted)return pairing_reply(404,[]);
 return pairing_reply(200,['site_id'=>'11111111-1111-4111-8111-111111111111','installation_id'=>$pending['installation_id'],'home_url'=>$pending['home_url'],'protocol'=>2,'editorial_ready'=>true,'credential_generation'=>max(1,$proofs),'connection_epoch'=>max(1,$proofs),'state'=>'preparing_storage']);
};add_filter('pre_http_request',$transport,10,3);
wp_set_current_user(0);pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit($input))&&$calls===0,'administrator required');
wp_set_current_user(1);$bad=$input;$bad['_wpnonce']='wrong';pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit($bad))&&$calls===0,'nonce required');
add_option('ll_publisher_pair_lock',(time()+60).':held','',false);pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit($input))&&$calls===0,'concurrent admin fenced');
update_option('ll_publisher_pair_lock','1:stale',false);
pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit($input))&&$accepted&&$proofs===1,'expired lock recovered, lost reply remains pending');
$pending=get_option(ListenLaterPublisher\PAIR_PENDING);$secret=$pending['credential'];$editorial=$pending['editorial_credential'];
pairing_check(!get_option(ListenLaterPublisher\PAIR_BOUND)&&!get_option('ll_publisher_connected'),'not falsely connected');
ob_start();ListenLaterPublisher\publisher_page();$html=ob_get_clean();foreach(['code','credential','editorial_credential','proof_secret']as$key)pairing_check(!str_contains($html,$pending[$key]),'secret never reflected in settings');
$originalHome=untrailingslashit(home_url());$clone=function($url){return $url.'/clone';};add_filter('home_url',$clone);
pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit(['operation'=>'pair_retry','_wpnonce'=>$nonce])),'cloned home cannot recover original');remove_filter('home_url',$clone);
$pending['expires_at']=1;update_option(ListenLaterPublisher\PAIR_PENDING,$pending,false);
pairing_check(ListenLaterPublisher\pairing_submit(['operation'=>'pair_retry','_wpnonce'=>$nonce])===true,'status recovers after code expiry');
pairing_check(!get_option(ListenLaterPublisher\PAIR_PENDING)&&ListenLaterPublisher\site_credential()===$secret,'candidate credential retained and temporary proof removed');
pairing_check(!ListenLaterPublisher\configured(),'pairing never enables widget');
pairing_check(get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION)===$editorial&&get_option(ListenLaterPublisher\PAIR_BOUND)['credential_generation']===1,'editorial secret and generation retained');
global $wpdb;$autoload=$wpdb->get_var($wpdb->prepare("SELECT autoload FROM {$wpdb->options} WHERE option_name=%s",ListenLaterPublisher\CREDENTIAL_OPTION));pairing_check(in_array($autoload,['off','no','auto-off'],true),'credential not autoloaded');
$editorAutoload=$wpdb->get_var($wpdb->prepare("SELECT autoload FROM {$wpdb->options} WHERE option_name=%s",ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION));pairing_check(in_array($editorAutoload,['off','no','auto-off'],true),'editorial credential not autoloaded');
// Storage readiness is verified again on Connect, and its success replaces the
// initially retained preparing-storage message without changing pair identity.
remove_filter('pre_http_request',$transport,10);
$beforeConnect=get_option(ListenLaterPublisher\PAIR_BOUND);$storageReady=false;$protocolReady=true;
$connectTransport=function($pre,$args,$url)use(&$storageReady,&$protocolReady){
 if(str_ends_with($url,'/publisher-connection/status'))return pairing_reply(200,['state'=>$storageReady?'connected':'preparing_storage','connection_epoch'=>ListenLaterPublisher\source_epoch()]);
 if(str_ends_with($url,'/publisher-site/protocol'))return pairing_reply(200,['protocol'=>2,'source_epoch'=>$protocolReady?ListenLaterPublisher\source_epoch():999]);
 throw new RuntimeException('Unexpected connection fixture route');
};add_filter('pre_http_request',$connectTransport,10,3);
$beforePendingLog=file_get_contents($diagnosticFile);
$pendingStatus=ListenLaterPublisher\connect_site();
pairing_check(is_wp_error($pendingStatus)&&$pendingStatus->get_error_code()==='configuration'&&!str_contains($pendingStatus->get_error_message(),'Support reference')&&!ListenLaterPublisher\configured()&&get_option(ListenLaterPublisher\PAIR_BOUND)===$beforeConnect,'storage not ready remains an ordinary pending state');
pairing_check($beforePendingLog===file_get_contents($diagnosticFile),'pending storage emits no failure');
$checkRef='6824d878-a29f-4f57-b73e-eec7931edfe0';
foreach (['upstream_rejection','response_format','response_validation','transport'] as $stage) {
    $statusFailure=function($pre,$args,$url)use($stage,$checkRef){
        pairing_check(str_ends_with($url,'/publisher-connection/status'),'status failure cannot redeem or negotiate');
        if($stage==='transport')return new WP_Error('network','PRIVATE_TRANSPORT_DETAIL');
        $result=pairing_reply($stage==='upstream_rejection'?503:200,['state'=>'unknown','connection_epoch'=>ListenLaterPublisher\source_epoch()]);
        $result['headers']=['x-publisher-support-reference'=>$checkRef];
        if($stage==='response_format')$result['body']='PRIVATE_MALFORMED_BODY';
        return $result;
    };
    add_filter('pre_http_request',$statusFailure,999,3);
    $failure=ListenLaterPublisher\connect_site();
    remove_filter('pre_http_request',$statusFailure,999);
    pairing_check(is_wp_error($failure)&&str_contains($failure->get_error_message(),'Support reference ')&&($stage==='transport'||str_contains($failure->get_error_message(),$checkRef)),'status failure displays its reference');
    $log=file_get_contents($diagnosticFile);
    pairing_check(str_contains($log,'"operation":"check_connection","phase":"'.$stage.'"')&&!str_contains($log,'PRIVATE_'),'status failure logs only safe diagnostic fields');
    pairing_check(get_option(ListenLaterPublisher\PAIR_BOUND)===$beforeConnect&&!ListenLaterPublisher\configured(),'failed status check preserves paired state');
}

$storageReady=true;$protocolReady=false;
pairing_check(is_wp_error(ListenLaterPublisher\connect_site())&&!ListenLaterPublisher\configured()&&get_option(ListenLaterPublisher\PAIR_BOUND)===$beforeConnect,'failed protocol proof does not mark storage ready');
$protocolReady=true;
pairing_check(ListenLaterPublisher\connect_site()===true&&ListenLaterPublisher\configured(),'ready storage and protocol proof enable the website');
$afterConnect=get_option(ListenLaterPublisher\PAIR_BOUND);$expectedConnect=$beforeConnect;$expectedConnect['state']='connected';
pairing_check($afterConnect===$expectedConnect,'connection refresh preserves the pair and updates only its state');
ob_start();ListenLaterPublisher\pairing_panel();$connectedHtml=ob_get_clean();
pairing_check(str_contains($connectedHtml,'Website connected and verified.')&&str_contains($connectedHtml,'Check connection')&&!str_contains($connectedHtml,'Preparing storage.')&&!str_contains($connectedHtml,'Enable connection after storage is ready'),'connected panel no longer claims storage is preparing');
ListenLaterPublisher\disconnect_site();
ob_start();ListenLaterPublisher\pairing_panel();$disconnectedHtml=ob_get_clean();
pairing_check(!str_contains($disconnectedHtml,'Website connected and verified.')&&str_contains($disconnectedHtml,'Enable connection after storage is ready'),'local disconnect no longer claims connected');
remove_filter('pre_http_request',$connectTransport,10);add_filter('pre_http_request',$transport,10,3);
// A replacement is staged without changing the working credential; lost replies recover.
$accepted=false;$replacementInput=['operation'=>'pair_code','_wpnonce'=>$nonce,'connection_code'=>ListenLaterPublisher\pairing_token()];
pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit($replacementInput))&&(bool)get_option(ListenLaterPublisher\PAIR_PENDING),'rotation stages pending candidate');
$rotating=get_option(ListenLaterPublisher\PAIR_PENDING);pairing_check(ListenLaterPublisher\site_credential()===$secret&&$rotating['credential']!==$secret&&get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION)===$editorial,'pending key does not replace active key');
pairing_check(ListenLaterPublisher\pairing_submit(['operation'=>'pair_retry','_wpnonce'=>$nonce])===true,'rotation recovers acknowledgement');
pairing_check(ListenLaterPublisher\site_credential()===$rotating['credential']&&ListenLaterPublisher\source_epoch()===2&&get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION)===$rotating['editorial_credential'],'rotation installs new epoch and key');
add_filter('home_url',$clone);pairing_check(!ListenLaterPublisher\transport_configured(),'clone cannot call original with copied credential');remove_filter('home_url',$clone);
$disconnect=ListenLaterPublisher\disconnect_site();pairing_check(is_wp_error($disconnect)&&str_contains($disconnect->get_error_message(),'locally')&&!ListenLaterPublisher\configured(),'local disconnect does not claim remote acknowledgement');
// A copied installation must explicitly stage a fresh identity, even after an initial failed attempt with the same code.
$accepted=false;add_filter('home_url',$clone);$cloneCode=ListenLaterPublisher\pairing_token();
ListenLaterPublisher\pairing_submit(['operation'=>'pair_code','_wpnonce'=>$nonce,'connection_code'=>$cloneCode]);
$copied=get_option(ListenLaterPublisher\PAIR_PENDING);$accepted=false;
ListenLaterPublisher\pairing_submit(['operation'=>'pair_new_site','_wpnonce'=>$nonce,'connection_code'=>$cloneCode]);
$fresh=get_option(ListenLaterPublisher\PAIR_PENDING);pairing_check($fresh['installation_id']!==$copied['installation_id']&&$fresh['credential']!==$copied['credential'],'explicit new clone registration stages fresh identity');
remove_filter('home_url',$clone);
remove_filter('pre_http_request',$transport,10);
// A successful site-only response must never acknowledge a version-2 pair.
$beforeBound=get_option(ListenLaterPublisher\PAIR_BOUND);$beforeEditor=get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION);$incompleteCode=ListenLaterPublisher\pairing_token();
$incompleteTransport=function($pre,$args,$url){$pending=get_option(ListenLaterPublisher\PAIR_PENDING);return pairing_reply(200,['site_id'=>'11111111-1111-4111-8111-111111111111','installation_id'=>$pending['installation_id'],'home_url'=>$pending['home_url'],'protocol'=>2,'connection_epoch'=>9,'state'=>'preparing_storage']);};
add_filter('pre_http_request',$incompleteTransport,10,3);
pairing_check(is_wp_error(ListenLaterPublisher\pairing_submit(['operation'=>'pair_code','_wpnonce'=>$nonce,'connection_code'=>$incompleteCode])),'incomplete pair acknowledgement rejected');
pairing_check(get_option(ListenLaterPublisher\PAIR_BOUND)===$beforeBound&&get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION)===$beforeEditor&&(bool)get_option(ListenLaterPublisher\PAIR_PENDING),'incomplete response cannot replace bound pair');
remove_filter('pre_http_request',$incompleteTransport,10);
// A request staged by the old plugin is retried with the exact legacy body, then clears old editorial privilege.
$legacy=get_option(ListenLaterPublisher\PAIR_PENDING);unset($legacy['enrollment_version'],$legacy['editorial_credential']);update_option(ListenLaterPublisher\PAIR_PENDING,$legacy,false);
$legacyTransport=function($pre,$args,$url){$pending=get_option(ListenLaterPublisher\PAIR_PENDING);pairing_check(!isset($args['headers']['X-LL-Admin-Authorization']),'legacy status has no editorial authority');if(str_ends_with($url,'/status'))return pairing_reply(404,[]);$body=json_decode($args['body'],true);pairing_check(count($body)===6&&!isset($body['enrollment_version'])&&!isset($body['editorial_credential']),'legacy retry retains exact six fields');return pairing_reply(200,['site_id'=>'11111111-1111-4111-8111-111111111111','installation_id'=>$pending['installation_id'],'home_url'=>$pending['home_url'],'protocol'=>2,'connection_epoch'=>10,'state'=>'preparing_storage']);};
add_filter('pre_http_request',$legacyTransport,10,3);
pairing_check(ListenLaterPublisher\pairing_submit(['operation'=>'pair_retry','_wpnonce'=>$nonce])===true&&!get_option(ListenLaterPublisher\EDITORIAL_CREDENTIAL_OPTION)&&!isset(get_option(ListenLaterPublisher\PAIR_BOUND)['editorial_ready']),'legacy retry removes editorial privilege');
remove_filter('pre_http_request',$legacyTransport,10);wp_set_current_user(0);
$diagnosticRef = '7d044684-bcaa-4f0f-97bc-767358df6198';
try {
    $failure = ListenLaterPublisher\pairing_failure('redeem','response_validation',200,$diagnosticRef);
    pairing_check(str_contains($failure->get_error_message(), $diagnosticRef), 'administrator sees backend support reference');
    $failure = ListenLaterPublisher\pairing_failure('status','transport',null,'PRIVATE_HEADER_VALUE');
    pairing_check(!str_contains($failure->get_error_message(), 'PRIVATE_HEADER_VALUE'), 'malformed reference excluded');
    $log = file_get_contents($diagnosticFile);
    pairing_check(str_contains($log, $diagnosticRef) && str_contains($log, 'response_validation') && !str_contains($log, 'PRIVATE_HEADER_VALUE') && !str_contains($log, $secret) && !str_contains($log, $editorial), 'pairing log carries safe stage and reference');
} finally {
    ini_set('error_log', $previousLog);
    unlink($diagnosticFile);
}
echo "PASS pairing WordPress: authorization, nonce, proof identity, locks/crash recovery, lost reply, expiry, clone isolation, private options and no widget activation\n";
