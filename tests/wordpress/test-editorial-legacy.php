<?php
require '/wordpress/wp-load.php';
function legacy_editorial_check($ok,$message){if(!$ok)throw new RuntimeException('LEGACY EDITORIAL FAILED: '.$message);}
delete_option(ListenLaterPublisher\PAIR_BOUND);
update_option('ll_publisher_service_url','https://legacy.example.test',false);
update_option('ll_publisher_site_id','legacy-pilot',false);
update_option(ListenLaterPublisher\CREDENTIAL_OPTION,str_repeat('s',43),false);
update_option('ll_publisher_connected','1');update_option('ll_publisher_connected_site',untrailingslashit(home_url()));
legacy_editorial_check(ListenLaterPublisher\editorial_credential()===null,'protocol 1 never gets editorial authority');
define('LL_PUBLISHER_PROTOCOL',2);
legacy_editorial_check(ListenLaterPublisher\editorial_credential()===null,'protocol 2 requires explicit operator credential');
define('LL_PUBLISHER_ADMIN_CREDENTIAL',str_repeat('e',43));
legacy_editorial_check(ListenLaterPublisher\editorial_credential()===LL_PUBLISHER_ADMIN_CREDENTIAL,'explicit legacy protocol 2 fallback works');
update_option(ListenLaterPublisher\CREDENTIAL_OPTION,LL_PUBLISHER_ADMIN_CREDENTIAL,false);
legacy_editorial_check(ListenLaterPublisher\editorial_credential()===null,'roles cannot share a credential');
update_option(ListenLaterPublisher\CREDENTIAL_OPTION,str_repeat('s',43),false);
define('LL_PUBLISHER_CONNECTION_ORIGIN','https://pairing.example.test');
legacy_editorial_check(ListenLaterPublisher\editorial_credential()===null,'pairing configuration cannot fall back to operator constant');
echo "PASS legacy editorial: explicit protocol 2 only, distinct operator role, no pairing fallback\n";
