from datetime import datetime, timezone
from unittest.mock import Mock

import pytest

from app import create_app
from services.discovery import DiscoveryService, TTLCache, parse_filters


@pytest.fixture
def app():
    return create_app({"TESTING": True, "RATELIMIT_ENABLED": False})


def sample(anime_id=1, **extra):
    return {"id": anime_id, "isAdult": False, "title": {"english": "Example"}, **extra}


def test_combined_filters_and_page():
    filters = parse_filters({"q": "story", "genre": "Action", "format": "TV", "year": "2024",
                             "season": "SPRING", "max_episodes": "13", "page": "2"})
    assert filters["sort"] == ["SEARCH_MATCH"]
    assert filters["episodes"] == 14
    assert filters["year"] == 2024
    assert filters["page"] == 2


@pytest.mark.parametrize("args", [{"page": "0"}, {"format": "INVALID"}, {"max_episodes": "bad"},
                                  {"year": "9999"}, {"q": "x"*101}, {"sort": "upcoming","status": "FINISHED"}])
def test_reject_invalid_filters(args):
    with pytest.raises(ValueError):
        parse_filters(args)


def test_discovery_cache_and_pagination(app):
    provider = app.extensions["discovery_service"].provider
    provider._graphql = Mock(return_value={"Page": {"media": [sample(), sample(2, isAdult=True)],
                                                     "pageInfo": {"hasNextPage": True}}})
    client = app.test_client()
    for _ in range(2):
        response = client.get("/api/discover?genre=Action")
        assert response.status_code == 200
        assert response.json["has_next"] is True
        assert [x["id"] for x in response.json["results"]] == [1]
        assert "public" in response.headers["Cache-Control"]
    provider._graphql.assert_called_once()


def test_calendar_filters_and_time_range(app):
    now = datetime.now(timezone.utc)
    start = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp())
    entries = [{"airingAt": start + 20, "episode": 2, "media": sample(type="ANIME")},
               {"airingAt": start + 40, "episode": 1, "media": sample(2, type="ANIME", isAdult=True)},
               {"airingAt": start - 1, "episode": 3, "media": sample(3, type="ANIME")}]
    app.extensions["discovery_service"].provider._graphql = Mock(return_value={"Page":{"airingSchedules":entries}})
    response = app.test_client().get("/api/calendar")
    assert response.status_code == 200
    assert [x["anime"]["id"] for x in response.json["results"]] == [1]
    assert app.test_client().get("/api/calendar?start=bad").status_code == 400


def test_cache_expiry_and_capacity():
    clock = [0]
    cache = TTLCache(1, clock=lambda: clock[0])
    loader = Mock(return_value=42)
    assert cache.get_or_load("a", 5, loader) == 42
    assert cache.get_or_load("a", 5, loader) == 42
    assert loader.call_count == 1
    clock[0] = 6
    cache.get_or_load("a", 5, loader)
    cache.get_or_load("b", 5, loader)
    assert list(cache.values) == ["b"]
    assert loader.call_count == 3


def test_patch_auth_validation_and_scope(app):
    client = app.test_client()
    service = app.extensions["supabase_service"]
    assert client.patch("/api/me/library/123", json={"progress": 1}).status_code == 401
    service.verify_user = Mock(return_value=Mock(id="user-1"))
    service.update_library_item = Mock(return_value=[{"anime_id":123, "progress":7}])
    headers = {"Authorization":"Bearer test"}
    assert client.patch("/api/me/library/123", json={"progress":True}, headers=headers).status_code == 400
    assert client.patch("/api/me/library/123", json={"user_id":"someone"}, headers=headers).status_code == 400
    result = client.patch("/api/me/library/123", json={"progress":7}, headers=headers)
    assert result.status_code == 200
    assert result.headers["Cache-Control"] == "no-store"
    service.update_library_item.assert_called_once_with("test", "user-1", 123, {"progress":7})


def test_provider_error_not_publicly_cached(app):
    app.extensions["discovery_service"].provider._graphql = Mock(side_effect=RuntimeError("test"))
    response = app.test_client().get("/api/discover")
    assert response.status_code == 502
    assert response.headers["Cache-Control"] == "no-store"


def test_pages_render(app):
    for path in ["/", "/library", "/anime/20", "/login"]:
        assert app.test_client().get(path).status_code == 200
