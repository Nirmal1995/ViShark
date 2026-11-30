<?php
/**
 * Title: Teach with StreamHub
 * Slug: streamhub-copybook/teach
 * Categories: streamhub
 * Description: The invitation to apply as a teacher.
 * Inserter: no
 *
 * @package streamhub-copybook
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"tagName":"section","anchor":"teach","align":"wide","className":"section teach","layout":{"type":"default"}} -->
<section id="teach" class="wp-block-group alignwide section teach"><!-- wp:heading -->
<h2 class="wp-block-heading"><?php esc_html_e( 'Teach with StreamHub', 'streamhub-copybook' ); ?></h2>
<!-- /wp:heading -->

<!-- wp:paragraph -->
<p><?php esc_html_e( 'Record lessons for your subject, set assignments and mark every hand-in in one place. Apply with your personal email. Once you are approved, you sign in with a StreamHub school address.', 'streamhub-copybook' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button -->
<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( streamhub_app_url( '/apply' ) ); ?>"><?php esc_html_e( 'Apply to teach', 'streamhub-copybook' ); ?></a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></section>
<!-- /wp:group -->
