FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ENV NODE_ENV=production PORT=4000
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://localhost:4000/health || exit 1
# Apply pending migrations, then start. Seeding is an explicit, separate step (see README).
CMD ["sh", "-c", "npx tsx db/migrate.ts && npx tsx src/index.ts"]
