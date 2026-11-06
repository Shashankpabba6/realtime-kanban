.PHONY: up test down
up:     ## postgres + 2 API replicas + nginx -> http://localhost:8080
	docker compose up -d --build web
test:
	docker compose run --rm tests
down:
	docker compose down
