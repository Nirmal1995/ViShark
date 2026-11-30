<?php
/**
 * Title: Courses
 * Slug: streamhub-copybook/courses
 * Categories: streamhub
 * Description: This year's courses and packs, live from the app.
 * Inserter: no
 *
 * @package streamhub-copybook
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"tagName":"section","anchor":"courses","align":"wide","className":"section","layout":{"type":"default"}} -->
<section id="courses" class="wp-block-group alignwide section"><!-- wp:heading -->
<h2 class="wp-block-heading"><?php esc_html_e( 'This year\'s courses', 'streamhub-copybook' ); ?></h2>
<!-- /wp:heading -->

<!-- wp:paragraph {"className":"section-lead"} -->
<p class="section-lead"><?php esc_html_e( 'Each course is one subject at one level, taught by its own teacher. Choose as many as you need when you sign up, or take a pack.', 'streamhub-copybook' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:streamhub/catalogue {"view":"courses"} /-->

<!-- wp:streamhub/catalogue {"view":"packs"} /-->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button -->
<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( streamhub_app_url( '/register' ) ); ?>"><?php esc_html_e( 'Sign up and choose your courses', 'streamhub-copybook' ); ?></a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></section>
<!-- /wp:group -->
