FROM python:3.13.11-slim-bookworm
# Git is used only for explicit version-control actions.
RUN apt-get update && apt-get install -y --no-install-recommends git openssh-client && rm -rf /var/lib/apt/lists/* \
    && groupadd -g 10001 mindmap && useradd -u 10001 -g 10001 -m mindmap \
    && install -d -o mindmap -g mindmap /data
WORKDIR /app
# Ship the MIT copyright and permission notices with the application.
COPY server.py LICENSE .
COPY static static
USER mindmap
EXPOSE 8080
CMD ["python", "-u", "server.py"]
