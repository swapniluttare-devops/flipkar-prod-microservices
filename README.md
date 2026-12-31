# Flipkart Production-Grade Microservices Architecture

A production-oriented e-commerce backend built with Microservices, Polyglot Persistence, Redis Distributed Locking, API Gateway Rate Limiting, Observability, DevSecOps CI/CD, and Kubernetes Auto-Scaling.

## Architecture Overview
- **API Gateway (Nginx):** Port 80 reverse proxy with IP rate limiting (5 req/sec, HTTP 429).
- **Product Service (Node.js + MongoDB + Redis):** Cache-Aside pattern with automatic cache invalidation.
- **Order Service (Node.js + PostgreSQL + Redis):** Redis Distributed Locks, PostgreSQL ACID transactions, and Idempotency-Key support.
- **Monitoring:** cAdvisor, Prometheus, and Grafana (Dashboard ID 14282).
- **CI/CD & Security:** GitHub Actions with Trivy vulnerability scanning and automated EC2 deployment.
- **Kubernetes:** Production manifests in k8s/ with probes, resource limits, and HPA auto-scaling.

## Quick Start
1. Start Infra: docker compose -f infra/docker-compose.yml up -d
2. Start Monitoring: docker compose -f infra/monitoring-compose.yml up -d
3. Test Gateway: curl http://localhost/api/products
