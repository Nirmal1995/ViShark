<?php
/**
 * Title: Footer
 * Slug: streamhub-copybook/footer
 * Categories: streamhub
 * Description: The app links again, and the year.
 * Inserter: no
 *
 * @package streamhub-copybook
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"align":"wide","className":"site-footer","layout":{"type":"flex","justifyContent":"space-between","flexWrap":"wrap"}} -->
<div class="wp-block-group alignwide site-footer"><!-- wp:paragraph -->
<p>© <?php echo esc_html( gmdate( 'Y' ) ); ?> StreamHub</p>
<!-- /wp:paragraph -->

<!-- wp:group {"tagName":"nav","layout":{"type":"flex","flexWrap":"wrap"}} -->
<nav class="wp-block-group" aria-label="<?php esc_attr_e( 'Footer', 'streamhub-copybook' ); ?>"><!-- wp:paragraph -->
<p><a href="<?php echo esc_url( streamhub_app_url( '/login' ) ); ?>"><?php esc_html_e( 'Sign in', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph -->
<p><a href="<?php echo esc_url( streamhub_app_url( '/register' ) ); ?>"><?php esc_html_e( 'Sign up', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph -->

<!-- wp:paragraph -->
<p><a href="<?php echo esc_url( streamhub_app_url( '/apply' ) ); ?>"><?php esc_html_e( 'Apply to teach', 'streamhub-copybook' ); ?></a></p>
<!-- /wp:paragraph --></nav>
<!-- /wp:group --></div>
<!-- /wp:group -->
