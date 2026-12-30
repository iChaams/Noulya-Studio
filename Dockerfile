FROM python:3-alpine

WORKDIR /app
COPY . .
# Bibliothèque standard seulement : rien à installer. Le service n'écrit aucun fichier.
USER nobody
ENV CMS_ECOUTE=0.0.0.0 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8765
CMD ["python", "interface.py"]
