from services.http_client import build_session
from services.normalizer import normalize_anilist_media

MEDIA_FIELDS = """
id idMal isAdult
title { romaji english native }
description(asHtml: false)
coverImage { large extraLarge }
bannerImage
averageScore
episodes
status
season
seasonYear
genres
format
siteUrl
"""

COLLECTION_QUERY = f"""
query ($page: Int, $sort: [MediaSort], $genre: String, $status: MediaStatus) {{
  Page(page: $page, perPage: 18) {{
    media(type: ANIME, sort: $sort, genre: $genre, status: $status, isAdult: false) {{
      {MEDIA_FIELDS}
    }}
  }}
}}
"""

SEARCH_QUERY = f"""
query ($page: Int, $search: String) {{
  Page(page: $page, perPage: 18) {{
    media(type: ANIME, search: $search, sort: SEARCH_MATCH, isAdult: false) {{
      {MEDIA_FIELDS}
    }}
  }}
}}
"""

DETAIL_QUERY = """
query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id idMal isAdult
    title { romaji english native }
    description(asHtml: false)
    coverImage { large extraLarge }
    bannerImage
    averageScore
    episodes
    status
    season
    seasonYear
    genres
    format
    duration
    startDate { year month day }
    endDate { year month day }
    studios(isMain: true) { nodes { name } }
    trailer { id site }
    nextAiringEpisode { episode airingAt }
    relations { edges { relationType node { id isAdult type title { english romaji } coverImage { large } averageScore episodes seasonYear format } } }
    siteUrl
    recommendations(perPage: 8, sort: RATING_DESC) {
      nodes {
        mediaRecommendation {
          id isAdult type
          title { romaji english }
          coverImage { large }
          averageScore
          episodes
          seasonYear
          format
        }
      }
    }
  }
}
"""

class AniListProvider:
    name = "anilist"

    def __init__(self, endpoint, timeout=15):
        self.endpoint = endpoint
        self.timeout = (3, timeout)
        self.session = build_session("AnimeX/2.0 (AniList metadata client)")

    def _graphql(self, query, variables=None):
        try:
            response = self.session.post(
                self.endpoint, json={"query": query, "variables": {k: v for k, v in (variables or {}).items() if v is not None}},
                timeout=self.timeout,
            )
            response.raise_for_status()
            payload = response.json()
        except Exception as exc:
            # Keep provider details in server logs; API layer returns a safe message.
            raise RuntimeError("AniList request failed.") from exc
        if payload.get("errors"):
            raise RuntimeError(payload["errors"][0].get("message", "AniList API error"))
        return payload.get("data") or {}

    def collection(self, name, page=1, genre=None):
        sort_map = {
            "trending": ["TRENDING_DESC"],
            "popular": ["POPULARITY_DESC"],
            "top-rated": ["SCORE_DESC"],
            "upcoming": ["POPULARITY_DESC"],
        }
        variables = {
            "page": page,
            "sort": sort_map[name],
            "genre": genre,
            "status": "NOT_YET_RELEASED" if name == "upcoming" else None,
        }
        data = self._graphql(COLLECTION_QUERY, variables)
        media = (data.get("Page") or {}).get("media") or []
        return {"provider": self.name, "collection": name,
                "results": [normalize_anilist_media(x) for x in media]}

    def search(self, term, page=1):
        data = self._graphql(SEARCH_QUERY, {"page": page, "search": term})
        media = (data.get("Page") or {}).get("media") or []
        return {"provider": self.name, "results": [normalize_anilist_media(x) for x in media]}

    def detail(self, anime_id):
        data = self._graphql(DETAIL_QUERY, {"id": anime_id})
        media = data.get("Media")
        if not media or media.get("isAdult") is not False:
            return None
        result = normalize_anilist_media(media, detailed=True)
        result["recommendations"] = []
        recs = (media.get("recommendations") or {}).get("nodes") or []
        for node in recs:
            recommended = node.get("mediaRecommendation")
            if recommended and recommended.get("isAdult") is False and recommended.get("type") == "ANIME":
                result["recommendations"].append(normalize_anilist_media(recommended))
        result["next_airing"] = media.get("nextAiringEpisode")
        result["relations"] = []
        for edge in (media.get("relations") or {}).get("edges") or []:
            node = edge.get("node") or {}
            if node.get("type") == "ANIME" and node.get("isAdult") is False:
                related = normalize_anilist_media(node)
                related["relation_type"] = edge.get("relationType")
                result["relations"].append(related)
        result["start_date"] = media.get("startDate")
        result["end_date"] = media.get("endDate")
        return result
