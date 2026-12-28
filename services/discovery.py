"""Validated AniList discovery and release calendar with bounded process-local cache."""
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from threading import RLock
from time import monotonic

from services.normalizer import normalize_anilist_media
from services.providers.anilist import MEDIA_FIELDS

SORTS = {
    "trending": ["TRENDING_DESC"], "popular": ["POPULARITY_DESC"],
    "top-rated": ["SCORE_DESC"], "upcoming": ["POPULARITY_DESC"],
    "newest": ["START_DATE_DESC"], "search": ["SEARCH_MATCH"],
}
FORMATS = {"TV", "TV_SHORT", "MOVIE", "OVA", "ONA", "SPECIAL"}
STATUSES = {"RELEASING", "FINISHED", "NOT_YET_RELEASED"}
SEASONS = {"WINTER", "SPRING", "SUMMER", "FALL"}
GENRES = ("Action", "Adventure", "Comedy", "Drama", "Fantasy", "Horror", "Mystery",
          "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Music",
          "Psychological", "Thriller", "Mecha")
PAGE_SIZE = 18
MAX_PAGE = 20

DISCOVER_QUERY = f"""
query ($page: Int, $search: String, $genre: String, $year: Int, $season: MediaSeason,
       $format: MediaFormat, $status: MediaStatus, $sort: [MediaSort], $episodes: Int) {{
  Page(page: $page, perPage: {PAGE_SIZE}) {{
    pageInfo {{ currentPage hasNextPage }}
    media(type: ANIME, isAdult: false, search: $search, genre: $genre, seasonYear: $year,
          season: $season, format: $format, status: $status, sort: $sort,
          episodes_lesser: $episodes) {{
      {MEDIA_FIELDS}
      nextAiringEpisode {{ episode airingAt }}
    }}
  }}
}}
"""

CALENDAR_QUERY = """
query ($page: Int, $start: Int, $end: Int) {
  Page(page: $page, perPage: 50) {
    pageInfo { hasNextPage }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      airingAt episode
      media { id title { english romaji } coverImage { large } isAdult type format }
    }
  }
}
"""


class TTLCache:
    """Small per-worker cache; never stores account data or unsuccessful responses."""
    def __init__(self, max_entries=256, clock=monotonic):
        self.max_entries = max_entries
        self.clock = clock
        self.values = OrderedDict()
        self.lock = RLock()

    def get_or_load(self, key, ttl, loader):
        with self.lock:
            item = self.values.get(key)
            if item and item[0] > self.clock():
                self.values.move_to_end(key)
                return item[1]
            self.values.pop(key, None)
        value = loader()
        with self.lock:
            self.values[key] = (self.clock() + ttl, value)
            self.values.move_to_end(key)
            while len(self.values) > self.max_entries:
                self.values.popitem(last=False)
        return value


def parse_filters(args):
    def choice(key, valid):
        value = (args.get(key) or "").strip()
        if value and value not in valid:
            raise ValueError(f"Invalid {key} filter.")
        return value or None

    def number(key, low, high, default=None):
        raw = args.get(key)
        if raw in (None, ""):
            return default
        try:
            value = int(raw)
        except (TypeError, ValueError):
            raise ValueError(f"Invalid {key}.") from None
        if not low <= value <= high:
            raise ValueError(f"{key} must be between {low} and {high}.")
        return value

    search = (args.get("q") or "").strip()
    if len(search) > 100:
        raise ValueError("Search query is too long.")
    sort = choice("sort", SORTS) or ("search" if search else "trending")
    if sort == "search" and not search:
        raise ValueError("Enter a title to search.")
    status = choice("status", STATUSES)
    if sort == "upcoming":
        if status and status != "NOT_YET_RELEASED":
            raise ValueError("Upcoming titles cannot have that status.")
        status = "NOT_YET_RELEASED"
    return {
        "page": number("page", 1, MAX_PAGE, 1),
        "search": search or None, "genre": choice("genre", GENRES),
        "year": number("year", 1940, 2100), "season": choice("season", SEASONS),
        "format": choice("format", FORMATS), "status": status,
        "sort": SORTS[sort], "episodes": (number("max_episodes", 1, 1000) + 1
                                           if args.get("max_episodes") not in (None, "") else None),
    }


class DiscoveryService:
    def __init__(self, provider, cache=None):
        self.provider = provider
        self.cache = cache or TTLCache()

    def discover(self, filters):
        key = ("discover", tuple((k, tuple(v) if isinstance(v, list) else v) for k, v in filters.items()))

        def load():
            page = self.provider._graphql(DISCOVER_QUERY, {k: v for k, v in filters.items() if v is not None}).get("Page") or {}
            results = []
            for media in page.get("media") or []:
                if not media or media.get("isAdult") is True:
                    continue
                item = normalize_anilist_media(media)
                item["next_airing"] = media.get("nextAiringEpisode")
                results.append(item)
            return {"provider": "anilist", "results": results,
                    "page": filters["page"],
                    "has_next": bool((page.get("pageInfo") or {}).get("hasNextPage")) and filters["page"] < MAX_PAGE}

        return self.cache.get_or_load(key, 120, load)

    def calendar(self, date, page):
        start = int(datetime.combine(date, datetime.min.time(), tzinfo=timezone.utc).timestamp())
        end = start + 7 * 86400
        def load():
            # AniList's range operators are exclusive. Include the first second of the week.
            data = self.provider._graphql(CALENDAR_QUERY, {"page": page, "start": start - 1, "end": end}).get("Page") or {}
            results = []
            for entry in data.get("airingSchedules") or []:
                media = entry.get("media") or {}
                if media.get("isAdult") is not False or media.get("type") != "ANIME":
                    continue
                if not start <= entry.get("airingAt", 0) < end:
                    continue
                item = normalize_anilist_media(media)
                results.append({"anime": item, "episode": entry.get("episode"), "airing_at": entry["airingAt"]})
            return {"results": results, "start": date.isoformat(), "end": (date + timedelta(days=6)).isoformat(),
                    "page": page, "has_next": bool((data.get("pageInfo") or {}).get("hasNextPage")) and page < MAX_PAGE}
        return self.cache.get_or_load(("calendar", date.isoformat(), page), 120, load)
