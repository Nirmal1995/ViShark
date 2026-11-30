<?php
/**
 * StreamHub WordPress configuration (ADR-056). Baked into the image.
 *
 * Nothing here is secret or specific to one environment: the task's
 * environment supplies the addresses, and ECS injects the secrets from SSM
 * (database password, the salt secret). A missing setting stops the page
 * with a 503 and one line in the log, instead of running half configured.
 *
 * @package streamhub
 */

declare(strict_types=1);

/** A required setting from the environment. */
function streamhub_env( string $name ): string {
	$value = getenv( $name );
	if ( false === $value || '' === $value ) {
		error_log( "wp-config: {$name} is not set" );
		if ( 'cli' !== PHP_SAPI ) {
			http_response_code( 503 );
		}
		exit( 1 );
	}
	return $value;
}

// Database (RDS MySQL, TLS on).
define( 'DB_NAME', streamhub_env( 'WORDPRESS_DB_NAME' ) );
define( 'DB_USER', streamhub_env( 'WORDPRESS_DB_USER' ) );
define( 'DB_PASSWORD', streamhub_env( 'WORDPRESS_DB_PASSWORD' ) );
define( 'DB_HOST', streamhub_env( 'WORDPRESS_DB_HOST' ) );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
if ( '1' === getenv( 'WORDPRESS_DB_TLS' ) ) {
	// Encrypted in transit; RDS's certificate authority is not in the image.
	define( 'MYSQL_CLIENT_FLAGS', MYSQLI_CLIENT_SSL | MYSQLI_CLIENT_SSL_DONT_VERIFY_SERVER_CERT );
}
$table_prefix = 'wp_'; // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited

/*
 * Keys and salts: WordPress wants eight random strings. One secret from SSM
 * (WORDPRESS_AUTH_SALT) is stretched into all eight, so there is one value to
 * keep and rotate. Rotating it signs everyone out.
 */
$streamhub_salt = streamhub_env( 'WORDPRESS_AUTH_SALT' );
foreach ( array( 'AUTH_KEY', 'SECURE_AUTH_KEY', 'LOGGED_IN_KEY', 'NONCE_KEY', 'AUTH_SALT', 'SECURE_AUTH_SALT', 'LOGGED_IN_SALT', 'NONCE_SALT' ) as $streamhub_key ) {
	define( $streamhub_key, hash_hmac( 'sha256', $streamhub_key, $streamhub_salt ) );
}
unset( $streamhub_salt, $streamhub_key );

// Addresses.
define( 'WP_HOME', rtrim( streamhub_env( 'WORDPRESS_HOME' ), '/' ) );
define( 'WP_SITEURL', WP_HOME );
define( 'STREAMHUB_APP_URL', rtrim( streamhub_env( 'STREAMHUB_APP_URL' ), '/' ) );

/*
 * Cloudflare ends TLS and the tunnel hands Apache plain HTTP. Cloudflare says
 * how the visitor connected. The header can be trusted because nothing else
 * can reach Apache: the task's security group has no inbound rules, and the
 * tunnel is its only way in.
 */
if ( 'https' === ( $_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '' )
	|| str_contains( (string) ( $_SERVER['HTTP_CF_VISITOR'] ?? '' ), '"https"' ) ) {
	$_SERVER['HTTPS'] = 'on';
}

// Code only changes through a new image (ADR-056): no editing, installing or
// updating from the admin, and no automatic updates writing to the container.
define( 'DISALLOW_FILE_EDIT', true );
define( 'DISALLOW_FILE_MODS', true );
define( 'AUTOMATIC_UPDATER_DISABLED', true );
define( 'WP_AUTO_UPDATE_CORE', false );
define( 'WP_DEFAULT_THEME', 'streamhub-copybook' );

define( 'WP_ENVIRONMENT_TYPE', getenv( 'WORDPRESS_ENVIRONMENT' ) ?: 'production' );
define( 'WP_POST_REVISIONS', 20 );
define( 'WP_DEBUG', false );
define( 'WP_DEBUG_DISPLAY', false );

if ( ! defined( 'ABSPATH' ) ) {
	define( 'ABSPATH', __DIR__ . '/' );
}
require_once ABSPATH . 'wp-settings.php';
