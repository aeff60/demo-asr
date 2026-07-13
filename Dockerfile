FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y ffmpeg libpq-dev gcc && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY api.py database.py main.py models.py outline_template.py pipeline.py ./

# Runtime data directories (also mounted as volumes in compose)
RUN mkdir -p /app/videos /app/frames /app/texts

CMD ["uvicorn", "api:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
