<?php
/**
 * Renders the StreamHub courses block (ADR-056).
 *
 * Views: "courses" (every course as a copybook cover), "packs" (the named
 * bundles), "stack" (three covers piled up, decoration for the hero).
 *
 * @package streamhub-copybook
 *
 * @var array<string, mixed> $attributes
 */

declare(strict_types=1);

defined( 'ABSPATH' ) || exit;

$streamhub_view      = in_array( $attributes['view'] ?? 'courses', array( 'courses', 'packs', 'stack' ), true ) ? $attributes['view'] : 'courses';
$streamhub_catalogue = streamhub_catalogue();
$streamhub_levels    = array(
	'HIGHER'   => __( 'Higher', 'streamhub-copybook' ),
	'ORDINARY' => __( 'Ordinary', 'streamhub-copybook' ),
);

if ( 'stack' === $streamhub_view ) {
	$streamhub_courses = array_slice( $streamhub_catalogue['courses'] ?? array(), 0, 3 );
	if ( ! $streamhub_courses ) {
		return;
	}
	echo '<div ' . get_block_wrapper_attributes( array( 'class' => 'cover-stack' ) ) . ' aria-hidden="true">';
	foreach ( $streamhub_courses as $streamhub_course ) {
		printf(
			'<div class="cover" style="--cover:%1$s"><span class="cover-top">%2$s</span><span class="cover-label"><span class="cover-line"><span class="cover-key">%3$s</span><strong class="cover-value">%4$s</strong></span></span><span class="cover-foot"></span></div>',
			esc_attr( streamhub_cover_colour( $streamhub_course['id'] ) ),
			esc_html( $streamhub_course['subject'] ),
			esc_html__( 'Subject', 'streamhub-copybook' ),
			esc_html( $streamhub_course['title'] )
		);
	}
	echo '</div>';
	return;
}

// Packs are an extra: no packs (or no answer from the app), no section.
if ( 'packs' === $streamhub_view && empty( $streamhub_catalogue['packs'] ) ) {
	return;
}

echo '<div ' . get_block_wrapper_attributes( array( 'class' => 'catalogue catalogue-' . $streamhub_view ) ) . '>';

if ( null === $streamhub_catalogue ) {
	printf(
		'<p class="catalogue-note">%1$s <a href="%2$s">%3$s</a></p>',
		esc_html__( 'The course list cannot be shown here right now.', 'streamhub-copybook' ),
		esc_url( streamhub_app_url( '/register' ) ),
		esc_html__( 'See it on the sign-up page.', 'streamhub-copybook' )
	);
} elseif ( 'courses' === $streamhub_view ) {
	if ( ! $streamhub_catalogue['courses'] ) {
		echo '<p class="catalogue-note">' . esc_html__( 'This year\'s courses are being set up. Check back soon.', 'streamhub-copybook' ) . '</p>';
	} else {
		echo '<ul class="cover-grid">';
		foreach ( $streamhub_catalogue['courses'] as $streamhub_course ) {
			$streamhub_teachers = implode( ', ', $streamhub_course['teachers'] );
			printf(
				'<li><div class="cover" style="--cover:%1$s"><span class="cover-top">%2$s</span><span class="cover-label"><span class="cover-line"><span class="cover-key">%3$s</span><strong class="cover-value">%4$s</strong></span><span class="cover-line"><span class="cover-key">%5$s</span><span class="cover-value">%6$s</span></span><span class="cover-line"><span class="cover-key">%7$s</span><span class="cover-value">%8$s</span></span></span></div></li>',
				esc_attr( streamhub_cover_colour( $streamhub_course['id'] ) ),
				esc_html( $streamhub_course['subject'] ),
				esc_html__( 'Subject', 'streamhub-copybook' ),
				esc_html( $streamhub_course['title'] ),
				esc_html__( 'Level', 'streamhub-copybook' ),
				esc_html( null === $streamhub_course['level'] ? __( 'All', 'streamhub-copybook' ) : $streamhub_levels[ $streamhub_course['level'] ] ),
				esc_html__( 'Teacher', 'streamhub-copybook' ),
				esc_html( '' !== $streamhub_teachers ? $streamhub_teachers : __( 'To be announced', 'streamhub-copybook' ) )
			);
		}
		echo '</ul>';
	}
} else {
	echo '<h3>' . esc_html__( 'Packs: several subjects, one sign-up', 'streamhub-copybook' ) . '</h3><ul class="pack-list">';
	foreach ( $streamhub_catalogue['packs'] as $streamhub_pack ) {
		echo '<li class="pack"><h3 class="pack-title">' . esc_html( $streamhub_pack['title'] ) . '</h3>';
		if ( '' !== $streamhub_pack['description'] ) {
			echo '<p>' . esc_html( $streamhub_pack['description'] ) . '</p>';
		}
		if ( $streamhub_pack['courses'] ) {
			echo '<p class="pack-courses"><span>' . esc_html__( 'Includes', 'streamhub-copybook' ) . '</span> ' . esc_html( implode( ', ', $streamhub_pack['courses'] ) ) . '</p>';
		}
		echo '</li>';
	}
	echo '</ul>';
}

echo '</div>';
