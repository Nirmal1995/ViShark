<?php
/**
 * Title: Header
 * Slug: streamhub-copybook/header
 * Categories: streamhub
 * Description: The site name, links to the sections of the home page, and the way into the app.
 * Inserter: no
 *
 * @package streamhub-copybook
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"align":"wide","className":"site-header","layout":{"type":"flex","justifyContent":"space-between","flexWrap":"wrap"}} -->
<div class="wp-block-group alignwide site-header"><!-- wp:site-title {"level":0} /-->

<!-- wp:group {"tagName":"nav","className":"site-nav","layout":{"type":"flex","flexWrap":"wrap"}} -->
<nav class="wp-block-group site-nav" aria-label="<?php esc_attr_e( 'Main', 'streamhub-copybook' ); ?>"><!-- wp:paragraph {"className":"site-nav-section"} -->
<p class="site-nav-section"><a href="<?php echo esc_url( home_url( '/#courses' ) ); ?>"><?php esc_html_e( 'Courses', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph {"className":"site-nav-section"} -->
<p class="site-nav-section"><a href="<?php echo esc_url( home_url( '/#how-it-works' ) ); ?>"><?php esc_html_e( 'How it works', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph {"className":"site-nav-section"} -->
<p class="site-nav-section"><a href="<?php echo esc_url( home_url( '/#teach' ) ); ?>"><?php esc_html_e( 'Teach', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph -->
<p><a href="<?php echo esc_url( streamhub_app_url( '/login' ) ); ?>"><?php esc_html_e( 'Sign in', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button {"className":"is-small"} -->
<div class="wp-block-button is-small"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( streamhub_app_url( '/register' ) ); ?>"><?php esc_html_e( 'Sign up', 'streamhub-copybook' ); ?></a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></nav>
<!-- /wp:group --></div>
<!-- /wp:group -->
