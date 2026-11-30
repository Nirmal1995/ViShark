<?php
/**
 * The live course list from the StreamHub API (ADR-056).
 *
 * WordPress asks the app for GET /api/v1/catalogue (signed out, the same list
 * the sign-up page shows) and keeps the answer for ten minutes. If the app is
 * slow or down, visitors get the last list that worked, and WordPress waits a
 * minute before asking again, so an outage of the app never slows down or
 * breaks the public site.
 *
 * @package streamhub-copybook
 */

declare(strict_types=1);

defined( 'ABSPATH' ) || exit;

const STREAMHUB_CATALOGUE_CACHE     = 'streamhub_catalogue';
const STREAMHUB_CATALOGUE_LAST_GOOD = 'streamhub_catalogue_last_good';

/** The eight copybook cover colours, in the app's order (apps/web/src/lib/covers.ts). */
const STREAMHUB_COVER_COLOURS = array(
	'#2E7D5B',
	'#2B5FA8',
	'#B23A3A',
	'#A85A12',
	'#6A4C9C',
	'#1F7378',
	'#6E6227',
	'#A3466F',
);

/**
 * A course's cover colour, the same as in the app: the same hash of its id
 * (hash * 31 + char code, as an unsigned 32-bit number).
 */
function streamhub_cover_colour( string $id ): string {
	$hash   = 0;
	$length = strlen( $id );
	for ( $i = 0; $i < $length; $i++ ) {
		$hash = ( $hash * 31 + ord( $id[ $i ] ) ) & 0xFFFFFFFF;
	}
	return STREAMHUB_COVER_COLOURS[ $hash % count( STREAMHUB_COVER_COLOURS ) ];
}

/** A string from the API, trimmed and cut to a sane length; '' for anything else. */
function streamhub_catalogue_text( mixed $value, int $max = 200 ): string {
	if ( ! is_string( $value ) ) {
		return '';
	}
	$value = trim( wp_strip_all_tags( $value ) );
	return mb_strlen( $value ) > $max ? mb_substr( $value, 0, $max - 1 ) . '…' : $value;
}

/**
 * Keeps only the fields the site shows, checked and typed. The API is ours,
 * but WordPress treats its answer like any other outside input.
 *
 * @param mixed $data The "data" member of the API's answer.
 * @return array{courses: list<array<string, mixed>>, packs: list<array<string, mixed>>}|null
 */
function streamhub_clean_catalogue( mixed $data ): ?array {
	if ( ! is_array( $data ) || ! isset( $data['courses'], $data['packs'] ) || ! is_array( $data['courses'] ) || ! is_array( $data['packs'] ) ) {
		return null;
	}
	$courses = array();
	foreach ( array_slice( $data['courses'], 0, 200 ) as $course ) {
		if ( ! is_array( $course ) || ! is_string( $course['id'] ?? null ) || ! preg_match( '/^[a-f0-9]{24}$/', $course['id'] ) ) {
			continue;
		}
		$title = streamhub_catalogue_text( $course['title'] ?? null, 120 );
		if ( '' === $title ) {
			continue;
		}
		$level     = $course['level'] ?? null;
		$teachers  = is_array( $course['teachers'] ?? null ) ? $course['teachers'] : array();
		$courses[] = array(
			'id'       => $course['id'],
			'title'    => $title,
			'subject'  => streamhub_catalogue_text( $course['subject'] ?? null, 80 ),
			'level'    => in_array( $level, array( 'HIGHER', 'ORDINARY' ), true ) ? $level : null,
			'teachers' => array_values( array_filter( array_map( 'streamhub_catalogue_text', array_slice( $teachers, 0, 6 ) ) ) ),
		);
	}
	$packs = array();
	foreach ( array_slice( $data['packs'], 0, 50 ) as $pack ) {
		if ( ! is_array( $pack ) ) {
			continue;
		}
		$title = streamhub_catalogue_text( $pack['title'] ?? null, 120 );
		if ( '' === $title ) {
			continue;
		}
		$in_pack = array();
		foreach ( is_array( $pack['courses'] ?? null ) ? array_slice( $pack['courses'], 0, 20 ) : array() as $course ) {
			$name = is_array( $course ) ? streamhub_catalogue_text( $course['title'] ?? null, 120 ) : '';
			if ( '' !== $name ) {
				$in_pack[] = $name;
			}
		}
		$packs[] = array(
			'title'       => $title,
			'description' => streamhub_catalogue_text( $pack['description'] ?? null, 400 ),
			'courses'     => $in_pack,
		);
	}
	return array(
		'courses' => $courses,
		'packs'   => $packs,
	);
}

/**
 * The catalogue to show: fresh from the cache, else from the API, else the
 * last good copy. Null only if the API has never answered.
 *
 * @return array{courses: list<array<string, mixed>>, packs: list<array<string, mixed>>}|null
 */
function streamhub_catalogue(): ?array {
	$cached = get_transient( STREAMHUB_CATALOGUE_CACHE );
	if ( is_array( $cached ) ) {
		return $cached['catalogue'] ?? null;
	}

	$response = wp_safe_remote_get(
		streamhub_app_url( '/api/v1/catalogue' ),
		array(
			'timeout'     => 3,
			'redirection' => 0,
			'user-agent'  => 'StreamHub-WordPress',
			'headers'     => array( 'Accept' => 'application/json' ),
		)
	);
	$catalogue = null;
	if ( ! is_wp_error( $response ) && 200 === wp_remote_retrieve_response_code( $response ) ) {
		$body      = json_decode( wp_remote_retrieve_body( $response ), true );
		$catalogue = streamhub_clean_catalogue( is_array( $body ) ? ( $body['data'] ?? null ) : null );
	}

	if ( null !== $catalogue ) {
		set_transient( STREAMHUB_CATALOGUE_CACHE, array( 'catalogue' => $catalogue ), 10 * MINUTE_IN_SECONDS );
		update_option( STREAMHUB_CATALOGUE_LAST_GOOD, $catalogue, false );
		return $catalogue;
	}

	$reason = is_wp_error( $response ) ? $response->get_error_code() : 'HTTP ' . wp_remote_retrieve_response_code( $response );
	// phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- one line per failed refresh, to the container log.
	error_log( 'streamhub catalogue: refresh failed (' . $reason . '), showing the last good copy' );
	$last_good = get_option( STREAMHUB_CATALOGUE_LAST_GOOD );
	$fallback  = is_array( $last_good ) ? $last_good : null;
	set_transient( STREAMHUB_CATALOGUE_CACHE, array( 'catalogue' => $fallback ), MINUTE_IN_SECONDS );
	return $fallback;
}
