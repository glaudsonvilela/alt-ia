FROM ghcr.io/foundry-rs/foundry:v1.10.1 AS foundry
FROM python:3.12-slim
WORKDIR /app
COPY --from=foundry /usr/local/bin/anvil /usr/local/bin/anvil
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10101 --create-home demo
COPY server.py fork_source.py fork_exchange.py ./
USER demo
ENV HOME=/tmp
EXPOSE 8840
CMD ["python", "server.py"]
