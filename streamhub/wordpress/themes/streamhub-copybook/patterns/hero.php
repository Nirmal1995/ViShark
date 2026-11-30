<?php
/**
 * Title: Hero
 * Slug: streamhub-copybook/hero
 * Categories: streamhub
 * Description: The opening: the promise on a ruled copybook page, and a pile of this year's course covers.
 * Inserter: no
 *
 * @package streamhub-copybook
 */

defined( 'ABSPATH' ) || exit;
?>
<!-- wp:group {"tagName":"section","align":"wide","className":"hero","layout":{"type":"default"}} -->
<section class="wp-block-group alignwide hero"><!-- wp:group {"className":"sheet","layout":{"type":"default"}} -->
<div class="wp-block-group sheet"><!-- wp:paragraph {"className":"mark"} -->
<p class="mark" aria-hidden="true">9/10</p>
<!-- /wp:paragraph -->

<!-- wp:heading {"level":1} -->
<h1 class="wp-block-heading"><?php esc_html_e( 'Lessons every week. Homework that comes back marked.', 'streamhub-copybook' ); ?></h1>
<!-- /wp:heading -->

<!-- wp:paragraph {"className":"lead"} -->
<p class="lead"><?php esc_html_e( 'StreamHub is an online school for Junior Cycle and Leaving Cert students. Pick your courses, watch each week\'s recorded lessons when it suits you, and hand in work that your teacher marks and returns with feedback.', 'streamhub-copybook' ); ?></p>
<!-- /wp:paragraph -->

<!-- wp:buttons -->
<div class="wp-block-buttons"><!-- wp:button -->
<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="<?php echo esc_url( streamhub_app_url( '/register' ) ); ?>"><?php esc_html_e( 'Sign up', 'streamhub-copybook' ); ?></a></div>
<!-- /wp:button -->

<!-- wp:button {"className":"is-style-outline"} -->
<div class="wp-block-button is-style-outline"><a class="wp-block-button__link wp-element-button" href="#courses"><?php esc_html_e( 'See this year\'s courses', 'streamhub-copybook' ); ?></a></div>
<!-- /wp:button --></div>
<!-- /wp:buttons --></div>
<!-- /wp:group -->

<!-- wp:streamhub/catalogue {"view":"stack"} /--></section>
<!-- /wp:group -->
