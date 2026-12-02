/**
 * Niche Daily: genre-based artist discovery → one track per artist.
 * Builds a feed batch in-app; nothing is written to Spotify playlists.
 */
import {
  pickTracksFromNicheArtists,
  type DiscoverTrack,
  type ServedHistory,
} from './artistDiscover'
import { fetchKnownArtistIds } from './knownArtists'
import type { PlaylistOptions } from './options'

export type { DiscoverTrack, ServedHistory } from './artistDiscover'

export interface DiscoverFeedResult {
  tracks: DiscoverTrack[]
  artistCount: number
  targetGenres: string[]
}

export interface DiscoverFeedInput {
  served?: ServedHistory
  /** Hard-blocked artist IDs — bookmarked artists never appear in the feed. */
  excludeArtistIds?: Set<string>
}

export async function generateDiscoverFeed(
  options: PlaylistOptions,
  market = 'US',
  input: DiscoverFeedInput = {}
): Promise<DiscoverFeedResult> {
  if (!options.genres.length && !options.anchorArtistIds.length) {
    throw new Error(
      'Add genres (e.g. country, edm) and/or anchor artist Spotify IDs.'
    )
  }

  const knownArtistIds = await fetchKnownArtistIds()

  const { tracks, artistCount, targetGenres } =
    await pickTracksFromNicheArtists(
      options,
      knownArtistIds,
      market,
      input.served ?? { trackIds: new Set<string>(), artistIds: new Set<string>() },
      input.excludeArtistIds ?? new Set<string>()
    )

  return { tracks, artistCount, targetGenres }
}
