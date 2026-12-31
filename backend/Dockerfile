ARG PYTHON_BASE=public.ecr.aws/docker/library/python:3.11-slim
FROM ${PYTHON_BASE}

RUN apt-get update && apt-get install -y --no-install-recommends tesseract-ocr tesseract-ocr-por fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
ENV OMP_THREAD_LIMIT=1

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/
COPY scripts/ ./scripts/

EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
