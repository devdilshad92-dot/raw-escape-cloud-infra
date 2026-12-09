---
paths:
  - "docker-compose.yml"
  - "Dockerfile*"
  - "infra/**"
  - ".github/**"
  - "monitoring/**"
---

# Infrastructure, Docker & CI/CD Rules

- **Containers:** Prefer multi-stage builds and non-root containers; avoid `latest` tags in production deployments.
- **Terraform (`/infra/terraform`):** Commit HCL only (never `.tfstate` or secrets). Use remote state with locking/encryption, environment variables, resource tags, and least-privilege IAM (no wildcards; prefer GitHub OIDC over static AWS keys).
- **Cost & Approval:** Estimate costs before adding AWS resources; never introduce EKS/ECS/K8s or run production `terraform apply` without explicit human approval.
- **Verify:** Run `terraform fmt -check`, `terraform validate`, and security/image scans in CI before deployment.

