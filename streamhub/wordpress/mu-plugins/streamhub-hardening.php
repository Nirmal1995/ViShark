<?php
/**
 * Plugin Name: StreamHub hardening
 * Description: Closes the WordPress features this site does not use and that attackers do (ADR-056). A must-use plugin: always on, cannot be switched off from the admin.
 * Version: 1.0.0
 * License: GPL-2.0-or-later
 *
 * Layers (each one alone would not be enough):
 *  - Cloudflare: Access in front of wp-admin and wp-login.php, WAF rules for
 *    xmlrpc.php and scripts in uploads, edge cache (Terraform).
 *  - Apache: denies xmlrpc.php, config files and PHP in uploads; headers.
 *  - This plugin: the same rules inside WordPress, plus the leaks that only
 *    WordPress knows about (user names, version).
 *  - wp-config.php: no file editing or installs from the admin; code only
 *    changes through a new image.
 *
 * @package streamhub
 */

declare(strict_types=1);

defined( 'ABSPATH' ) || exit;

// XML-RPC and pingbacks: unused, and the usual target of password guessing.
add_filter( 'xmlrpc_enabled', '__return_false' );
add_filter( 'xmlrpc_methods', '__return_empty_array' );
add_filter( 'pings_open', '__return_false' );
add_filter(
	'wp_headers',
	static function ( array $headers ): array {
		unset( $headers['X-Pingback'] );
		return $headers;
	}
);

// Application passwords: nothing signs in to the REST API with them.
add_filter( 'wp_is_application_passwords_available', '__return_false' );

// The WordPress version: not in the page, feeds or asset URLs.
remove_action( 'wp_head', 'wp_generator' );
add_filter( 'the_generator', '__return_empty_string' );
remove_action( 'wp_head', 'rsd_link' );
remove_action( 'wp_head', 'wlwmanifest_link' );

// Emoji: an inline script and a remote image service the site does not need.
remove_action( 'wp_head', 'print_emoji_detection_script', 7 );
remove_action( 'wp_print_styles', 'print_emoji_styles' );
remove_action( 'admin_print_scripts', 'print_emoji_detection_script' );
remove_action( 'admin_print_styles', 'print_emoji_styles' );
add_filter( 'emoji_svg_url', '__return_false' );

/*
 * User names. Knowing a valid login name is half of a password-guessing
 * attack, and WordPress gives them away in four places: ?author=1 redirects,
 * author archives, the REST users endpoint and oEmbed data. The site has no
 * author pages, so all four are closed to visitors.
 */
add_filter( 'author_rewrite_rules', '__return_empty_array' );
add_action(
	'template_redirect',
	static function (): void {
		// phpcs:ignore WordPress.Security.NonceVerification.Recommended -- read only to refuse it.
		if ( isset( $_GET['author'] ) || is_author() ) {
			global $wp_query;
			$wp_query->set_404();
			status_header( 404 );
			nocache_headers();
		}
	},
	1
);
add_filter(
	'rest_endpoints',
	static function ( array $endpoints ): array {
		if ( is_user_logged_in() ) {
			return $endpoints; // The block editor lists users.
		}
		foreach ( array_keys( $endpoints ) as $route ) {
			if ( str_starts_with( $route, '/wp/v2/users' ) ) {
				unset( $endpoints[ $route ] );
			}
		}
		return $endpoints;
	}
);
add_filter(
	'oembed_response_data',
	static function ( array $data ): array {
		unset( $data['author_name'], $data['author_url'] );
		return $data;
	}
);
add_filter(
	'wp_sitemaps_add_provider',
	static fn ( $provider, string $name ) => 'users' === $name ? false : $provider,
	10,
	2
);

// The same answer for a wrong user name and a wrong password.
add_filter(
	'login_errors',
	static fn (): string => __( 'The email address or password is not right.' )
);

/*
 * A content security policy for the public pages. WordPress prints inline
 * styles and a few inline scripts, so those stay allowed; everything is
 * loaded from this site only, the page cannot be framed elsewhere, and forms
 * can only post here or to the app.
 */
add_action(
	'send_headers',
	static function (): void {
		if ( is_admin() || headers_sent() ) {
			return;
		}
		$app = defined( 'STREAMHUB_APP_URL' ) ? ' ' . esc_url_raw( (string) STREAMHUB_APP_URL ) : '';
		header(
			"Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'" . $app
		);
	}
);
