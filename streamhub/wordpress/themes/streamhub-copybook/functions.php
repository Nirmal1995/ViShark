<?php
/**
 * StreamHub Copybook theme (ADR-056).
 *
 * A block theme: layout lives in templates/ and patterns/, styles in
 * theme.json and assets/css/site.css. The only PHP is the link to the app
 * and the live catalogue block.
 *
 * @package streamhub-copybook
 */

declare(strict_types=1);

defined( 'ABSPATH' ) || exit;

require_once __DIR__ . '/inc/catalogue.php';

/**
 * A URL in the StreamHub web app, for example streamhub_app_url( '/register' ).
 * The app's address comes from wp-config.php (STREAMHUB_APP_URL, set from the
 * task's environment), so the theme holds no domain.
 */
function streamhub_app_url( string $path = '/' ): string {
	$base = defined( 'STREAMHUB_APP_URL' ) ? (string) STREAMHUB_APP_URL : '';
	if ( '' === $base ) {
		return home_url( $path );
	}
	return rtrim( $base, '/' ) . '/' . ltrim( $path, '/' );
}

add_action(
	'after_setup_theme',
	static function (): void {
		add_theme_support( 'editor-styles' );
		add_editor_style( 'assets/css/site.css' );
		remove_theme_support( 'core-block-patterns' );
	}
);

add_action(
	'wp_enqueue_scripts',
	static function (): void {
		$theme = wp_get_theme();
		wp_enqueue_style(
			'streamhub-copybook',
			get_theme_file_uri( 'assets/css/site.css' ),
			array(),
			(string) $theme->get( 'Version' )
		);
	}
);

add_action(
	'init',
	static function (): void {
		register_block_pattern_category(
			'streamhub',
			array( 'label' => __( 'StreamHub', 'streamhub-copybook' ) )
		);
		register_block_type( __DIR__ . '/blocks/catalogue' );
	}
);

// The site's own patterns only: none from the public pattern directory.
add_filter( 'should_load_remote_block_patterns', '__return_false' );
