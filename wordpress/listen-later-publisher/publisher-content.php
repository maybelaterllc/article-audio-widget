<?php
namespace ListenLaterPublisher;
defined('ABSPATH') || exit;

// The protocol-1 wrappers preserve the deployed pilot's extraction behavior.
function block_html($blocks, $policy = 'wp-v1') {
    $html = '';
    $excluded = ['core/image', 'core/gallery', 'core/audio', 'core/video', 'core/embed', 'core/separator', 'core/spacer'];
    if ($policy === 'wp-v2') $excluded[] = 'core/table';
    $supported = [null, 'core/freeform', 'core/paragraph', 'core/heading', 'core/list', 'core/list-item', 'core/quote', 'core/pullquote', 'core/group', 'core/columns', 'core/column', 'core/code', 'core/preformatted'];
    foreach ($blocks as $block) {
        $name = $block['blockName'] ?? null;
        if (in_array($name, $excluded, true)) {
            continue;
        }
        if (!in_array($name, $supported, true)) {
            return new \WP_Error('unsupported_content', 'This article contains content that cannot be narrated safely.', ['status' => 422]);
        }
        if (!empty($block['innerBlocks'])) {
            // Preserve prose in parent blocks (notably nested list items), inserting
            // supported children at the parser's null placeholders in document order.
            $index = 0;
            foreach ($block['innerContent'] as $fragment) {
                if ($fragment === null) {
                    if (!isset($block['innerBlocks'][$index])) {
                        return new \WP_Error('unsupported_content', 'This article has an invalid block structure.', ['status'=>422]);
                    }
                    $inner = block_html([$block['innerBlocks'][$index++]], $policy);
                    if (is_wp_error($inner)) { return $inner; }
                    $html .= "\n\n" . $inner . "\n\n";
                } else {
                    $html .= $fragment;
                }
            }
            if ($index !== count($block['innerBlocks'])) {
                return new \WP_Error('unsupported_content', 'This article has an invalid block structure.', ['status'=>422]);
            }
            $html .= "\n\n";
        } else {
            $html .= ($block['innerHTML'] ?? '') . "\n\n";
        }
    }
    return $html;
}

function plain_text($html) {
    // Do not execute shortcodes, dynamic blocks, or front-end content filters.
    $html = preg_replace('/\[caption\b[^\]]*\].*?\[\/caption\]/si', '', $html);
    $document = new \DOMDocument();
    $previous = libxml_use_internal_errors(true);
    $document->loadHTML('<?xml encoding="utf-8" ?><div>' . $html . '</div>', LIBXML_NONET);
    libxml_clear_errors();
    libxml_use_internal_errors($previous);
    $xpath = new \DOMXPath($document);
    foreach ($xpath->query('//script|//style|//nav|//aside|//figure[not(.//table)]|//figcaption|//form|//iframe|//noscript|//img|//*[@hidden]|//*[@aria-hidden="true"]') as $node) {
        $node->parentNode->removeChild($node);
    }
    if ($xpath->query('//table')->length) {
        return new \WP_Error('unsupported_content', 'Tables need editorial handling before narration.', ['status' => 422]);
    }
    foreach ($xpath->query('//pre') as $node) {
        $node->parentNode->replaceChild($document->createTextNode("\n\nCode example omitted. See the article for the code.\n\n"), $node);
    }
    $noncode_text = '';
    foreach ($xpath->query('//text()[not(ancestor::code)]') as $node) {
        $noncode_text .= $node->nodeValue;
    }
    if (preg_match('/\[\/?[a-zA-Z][^\]]*\]/', $noncode_text)) {
        return new \WP_Error('unsupported_shortcode', 'This article contains a shortcode that cannot be narrated safely.', ['status' => 422]);
    }
    foreach ($xpath->query('//p|//h1|//h2|//h3|//h4|//h5|//h6|//li|//blockquote|//div|//br') as $node) {
        // Opening boundaries matter for classic nested lists as well as Gutenberg.
        $node->parentNode->insertBefore($document->createTextNode("\n\n"), $node);
        $node->appendChild($document->createTextNode("\n\n"));
    }
    $text = html_entity_decode($document->textContent, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $text = preg_replace('/[^\S\n]+/u', ' ', $text);
    $text = preg_replace('/ *\n */u', "\n", $text);
    return trim(preg_replace('/\n{3,}/', "\n\n", $text));
}

function article_text($post) {
    $html = block_html(parse_blocks($post->post_content));
    if (is_wp_error($html)) {
        return $html;
    }
    $body = plain_text($html);
    if (is_wp_error($body)) {
        return $body;
    }
    $title = html_entity_decode(wp_strip_all_tags($post->post_title), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    return trim($title) . "\n\n" . $body;
}

// Metadata comes from stored WordPress fields, not rendered front-end content.
function metadata_text($value) {
    if ($value === null) return null;
    if (!is_string($value) || strpos($value,"\0") !== false || preg_match('//u',$value) !== 1) return new \WP_Error('invalid_metadata','This article has invalid text metadata.',['status'=>422]);
    $text = wp_strip_all_tags(html_entity_decode($value, ENT_QUOTES | ENT_HTML5, 'UTF-8'));
    $text = trim(preg_replace('/\s+/u',' ',$text));
    return $text === '' ? null : $text;
}
function source_publication_time($value) {
    if (!is_string($value) || !preg_match('/\A[1-9][0-9]{3}-[0-9]{2}-[0-9]{2} [0-9]{2}:[0-9]{2}:[0-9]{2}\z/',$value)) return null;
    $date = \DateTimeImmutable::createFromFormat('!Y-m-d H:i:s',$value,new \DateTimeZone('UTC'));
    $errors = \DateTimeImmutable::getLastErrors();
    if (!$date || ($errors && ($errors['warning_count'] || $errors['error_count'])) || $date->format('Y-m-d H:i:s') !== $value) return null;
    return $date->format('Y-m-d\TH:i:s\Z');
}
function source_metadata(\WP_Post $post) {
    $title = metadata_text($post->post_title);
    if (is_wp_error($title)) return $title;
    if ($title === null) return new \WP_Error('invalid_metadata','Add an article title before requesting narration.',['status'=>422]);
    $author = metadata_text($post->post_author ? get_the_author_meta('display_name',$post->post_author) : null);
    $publication = metadata_text(get_option('blogname',null));
    foreach ([$author,$publication] as $value) if (is_wp_error($value)) return $value;
    $url = get_permalink($post);
    if (!is_string($url)) return new \WP_Error('invalid_metadata','This article needs a valid public URL.',['status'=>422]);
    $url = trim(html_entity_decode($url,ENT_QUOTES | ENT_HTML5,'UTF-8'));
    $parts = wp_parse_url($url);
    if (!$parts || !in_array($parts['scheme'] ?? '',['https','http'],true) || empty($parts['host']) || isset($parts['user']) || isset($parts['pass']) || preg_match('/[\x00-\x20\x7f]/',$url)) return new \WP_Error('invalid_metadata','This article needs a valid public URL.',['status'=>422]);
    return ['title'=>$title,'author'=>$author,'publication_name'=>$publication,'article_url'=>$url,'source_published_at'=>source_publication_time($post->post_date_gmt)];
}
function content_node_text($node) {
    if ($node->nodeType === XML_TEXT_NODE || $node->nodeType === XML_CDATA_SECTION_NODE) return $node->nodeValue;
    if ($node->nodeType !== XML_ELEMENT_NODE && $node->nodeType !== XML_DOCUMENT_NODE) return '';
    $name = strtolower($node->nodeName);
    if ($name === 'br') return "\n\n";
    $text = '';
    foreach ($node->childNodes as $child) $text .= content_node_text($child);
    if (in_array($name,['p','h1','h2','h3','h4','h5','h6','li','ul','ol','blockquote','div','section','article','dt','dd'],true)) return "\n\n".$text."\n\n";
    return $text;
}
function content_plain_text($html) {
    // Preserve literal inline code while removing complete legacy image captions.
    $code = []; $prefix = 'LLCODE';
    while (strpos($html,$prefix)!==false) $prefix .= 'X';
    $html = preg_replace_callback('/<code\b[^>]*>.*?<\/code\s*>/si',function($match)use(&$code,$prefix){$key=$prefix.count($code).'END';$code[$key]=$match[0];return $key;},$html);
    $html = preg_replace('/\[caption\b[^\]]*\].*?\[\/caption\]/si','',$html);
    $html = strtr($html,$code);
    $document = new \DOMDocument();$previous = libxml_use_internal_errors(true);
    try {$loaded=$document->loadHTML('<?xml encoding="utf-8" ?><div>'.$html.'</div>',LIBXML_NONET);}
    finally {libxml_clear_errors();libxml_use_internal_errors($previous);}
    if (!$loaded) return new \WP_Error('invalid_content','This article has invalid HTML.',['status'=>422]);
    $xpath = new \DOMXPath($document);
    // A table is one omitted subtree: headers, captions, merged cells and nested tables.
    foreach ($xpath->query('//table|//script|//style|//nav|//aside|//figure|//figcaption|//form|//iframe|//noscript|//img|//audio|//video|//object|//embed|//svg|//canvas|//template|//*[@hidden]|//*[@aria-hidden="true"]') as $node) {
        if ($node->parentNode) $node->parentNode->removeChild($node);
    }
    foreach ($xpath->query('//pre') as $node) $node->parentNode->replaceChild($document->createTextNode("\n\nCode example omitted. See the article for the code.\n\n"),$node);
    $noncode='';foreach ($xpath->query('//text()[not(ancestor::code)]') as $node) $noncode.=$node->nodeValue;
    if (preg_match('/\[\/?[a-zA-Z][^\]]*\]/',$noncode)) return new \WP_Error('unsupported_shortcode','This article contains a shortcode that cannot be narrated safely.',['status'=>422]);
    // DOM has already decoded HTML entities once; a second decode would change literal text.
    $text=content_node_text($document->documentElement);
    $text=preg_replace('/[^\S\n]+/u',' ',$text);$text=preg_replace('/ *\n */u',"\n",$text);
    return trim(preg_replace('/\n{3,}/',"\n\n",$text));
}
function extract_content(\WP_Post $post) {
    if (!is_string($post->post_content) || strpos($post->post_content,"\0")!==false || preg_match('//u',$post->post_content)!==1) return new \WP_Error('invalid_content','This article has invalid content.',['status'=>422]);
    $title=metadata_text($post->post_title);if(is_wp_error($title))return $title;
    $html=block_html(parse_blocks(str_replace(["\r\n","\r"],"\n",$post->post_content)),'wp-v2');if(is_wp_error($html))return $html;
    $body=content_plain_text($html);if(is_wp_error($body))return $body;
    $parts=[];if($title!==null)$parts[]=$title;if($body!=='')$parts[]=$body;
    if (!$parts) return new \WP_Error('empty_content','This article has no supported text to narrate.',['status'=>422]);
    return ['text'=>implode("\n\n",$parts),'policy'=>'wp-v2'];
}
