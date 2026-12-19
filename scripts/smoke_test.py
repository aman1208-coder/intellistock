#!/usr/bin/env python3
"""Run a small authenticated IntelliStock API smoke test."""

from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen


TIMEOUT_SECONDS = 20
FAILURES: list[str] = []


class SmokeTestError(Exception):
    pass


def expect_dict(value: Any) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise SmokeTestError("unexpected response shape")
    return value


def expect_list(value: Any) -> list[Any]:
    if not isinstance(value, list):
        raise SmokeTestError("unexpected response shape")
    return value


def request_json(
    base_url: str,
    path: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    token: str | None = None,
) -> Any:
    headers = {"Accept": "application/json"}
    body = None
    if payload is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(payload).encode("utf-8")
    if token:
        headers["Authorization"] = f"Bearer {token}"

    request = Request(
        f"{base_url}{path}",
        data=body,
        headers=headers,
        method=method,
    )
    try:
        with urlopen(request, timeout=TIMEOUT_SECONDS) as response:
            response_body = response.read()
    except HTTPError as exc:
        raise SmokeTestError(f"HTTP {exc.code}") from None
    except (URLError, TimeoutError, OSError):
        raise SmokeTestError("connection failed") from None

    if not response_body:
        return None
    try:
        return json.loads(response_body)
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise SmokeTestError("response was not valid JSON") from None


def print_result(name: str, action) -> Any:
    try:
        result = action()
    except SmokeTestError as exc:
        FAILURES.append(name)
        print(f"FAIL {name}: {exc}")
        return None
    except (KeyError, IndexError, TypeError, ValueError):
        FAILURES.append(name)
        print(f"FAIL {name}: unexpected response shape")
        return None
    print(f"PASS {name}")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--api-base-url",
        default=os.environ.get("API_BASE_URL", ""),
        help="API origin; may also be set with API_BASE_URL",
    )
    parser.add_argument(
        "--username",
        default=os.environ.get("ADMIN_USERNAME", ""),
        help="Admin username; may also be set with ADMIN_USERNAME",
    )
    parser.add_argument(
        "--password",
        default=os.environ.get("ADMIN_PASSWORD", ""),
        help="Admin password; may also be set with ADMIN_PASSWORD",
    )
    args = parser.parse_args()

    base_url = args.api_base_url.rstrip("/")
    parsed_url = urlsplit(base_url)
    if (
        parsed_url.scheme not in {"http", "https"}
        or not parsed_url.netloc
        or parsed_url.username is not None
        or parsed_url.password is not None
    ):
        print("FAIL configuration: set a valid API_BASE_URL or --api-base-url")
        return 2
    if not args.username or not args.password:
        print("FAIL configuration: set ADMIN_USERNAME and ADMIN_PASSWORD")
        return 2

    def check_health() -> dict[str, Any]:
        response = expect_dict(request_json(base_url, "/health"))
        if response.get("status") != "ok":
            raise SmokeTestError("unexpected service status")
        return response

    def check_login() -> dict[str, Any]:
        response = expect_dict(
            request_json(
                base_url,
                "/api/auth/login",
                method="POST",
                payload={"username": args.username, "password": args.password},
            )
        )
        if not isinstance(response.get("access_token"), str):
            raise SmokeTestError("access token missing from response")
        return response

    print_result("health", check_health)
    login = print_result("login", check_login)
    token = login.get("access_token") if login else None

    if token is None:
        for check in (
            "authenticated inventory read",
            "safe-sale concurrency endpoint",
            "Banker's check endpoint",
            "forecast endpoint",
            "observability endpoint",
        ):
            print(f"FAIL {check}: login required")
        return 1

    products = print_result(
        "authenticated inventory read",
        lambda: expect_list(
            request_json(base_url, "/api/products?limit=100", token=token)
        ),
    )
    product = next(
        (
            item
            for item in products or []
            if isinstance(item, dict) and item.get("stock_quantity", 0) > 0
        ),
        None,
    )
    if products is not None and product is None:
        FAILURES.append("safe-sale concurrency endpoint")
        print("FAIL safe-sale concurrency endpoint: no in-stock product")
    elif product is not None:
        print_result(
            "safe-sale concurrency endpoint",
            lambda: expect_dict(
                request_json(
                    base_url,
                    "/api/inventory/transact-safe",
                    method="POST",
                    payload={"product_id": product["id"], "quantity": 1},
                    token=token,
                )
            ),
        )
    else:
        FAILURES.append("safe-sale concurrency endpoint")
        print("FAIL safe-sale concurrency endpoint: inventory read failed")

    warehouses = print_result(
        "warehouse read for Banker's check",
        lambda: expect_list(
            request_json(base_url, "/api/warehouses", token=token)
        ),
    )
    warehouse = next(iter(warehouses or []), None)
    if isinstance(warehouse, dict):
        warehouse_id = warehouse["id"]
        capacity = warehouse["total_capacity"]
        available = warehouse["available_capacity"]
        process_id = f"smoke-{uuid.uuid4().hex}"

        def check_banker() -> dict[str, Any]:
            response = expect_dict(
                request_json(
                    base_url,
                    "/api/inventory/allocate-warehouse-slot",
                    method="POST",
                    payload={
                        "warehouse_id": warehouse_id,
                        "process_id": process_id,
                        "total_resources": {
                            "capacity": capacity,
                            "dock_bays": 1,
                            "equipment": 1,
                        },
                        "available_resources": {
                            "capacity": available,
                            "dock_bays": 1,
                            "equipment": 1,
                        },
                        "max_claim": {
                            "capacity": 0,
                            "dock_bays": 0,
                            "equipment": 0,
                        },
                        "request_vector": {
                            "capacity": 0,
                            "dock_bays": 0,
                            "equipment": 0,
                        },
                    },
                    token=token,
                )
            )
            if response.get("allocated") is not True:
                raise SmokeTestError("allocation was not approved")
            return response

        banker_result = print_result("Banker's check endpoint", check_banker)
        if banker_result is not None:
            print_result(
                "Banker's state cleanup",
                lambda: expect_dict(
                    request_json(
                        base_url,
                        f"/api/inventory/reset-warehouse-state/{warehouse_id}",
                        method="POST",
                        token=token,
                    )
                ),
            )
    else:
        FAILURES.append("Banker's check endpoint")
        print("FAIL Banker's check endpoint: warehouse read failed or was empty")

    transactions = print_result(
        "transaction read for forecast",
        lambda: expect_list(
            request_json(base_url, "/api/transactions?limit=100", token=token)
        ),
    )
    transaction = next(iter(transactions or []), None)
    if isinstance(transaction, dict):
        print_result(
            "forecast endpoint",
            lambda: expect_dict(
                request_json(
                    base_url,
                    f"/api/ai/forecast/{transaction['product_id']}",
                    token=token,
                )
            ),
        )
    else:
        FAILURES.append("forecast endpoint")
        print("FAIL forecast endpoint: transaction read failed or was empty")

    print_result(
        "observability endpoint",
        lambda: expect_dict(
            request_json(base_url, "/api/observability/status", token=token)
        ),
    )
    return 0 if not FAILURES else 1


if __name__ == "__main__":
    sys.exit(main())
