<div align="center">

<img src="docs/brand/smartfin-icon.svg" alt="SmartFin logo" width="96">

# SmartFin

**Self-hosted personal finance that follows your real money cycle, not the calendar.**

Connect your Israeli bank accounts and credit cards, and SmartFin imports, categorizes and forecasts the rest.

![React 19](https://img.shields.io/badge/React-19-149ECA?logo=react&logoColor=white)
![Node 24](https://img.shields.io/badge/Node.js-24-5FA04E?logo=nodedotjs&logoColor=white)
![Express 5](https://img.shields.io/badge/Express-5-000000?logo=express&logoColor=white)
![MySQL 8](https://img.shields.io/badge/MySQL-8-4479A1?logo=mysql&logoColor=white)
![Docker Compose](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)

<img src="docs/screenshots/desktop-dashboard.webp" alt="Dashboard with net position, forecast, spending trend and category budgets" width="900">

</div>

## Features

- **Bank and card sync.** Imports from 11 banks and 6 credit card companies twice a day, and avoids counting card purchases again when the bank settles the bill.
- **Automatic categories.** Gemini sorts imported transactions into your existing categories.
- **Your own financial cycle.** If your card is charged on the 10th, your month runs from the 10th to the 9th.
- **Forecasts.** See where the cycle is likely to end, with a range, and how much is safe to spend each day.
- **Budgets and insights.** Category limits, spending pace, trends, and weekend versus weekday habits.
- **Commitments.** Track subscriptions, loans and installments. Recurring charges are detected for you.
- **Savings and investments.** Set goals, add deposits and see when you'll get there.
- **Foreign currency.** Converts to shekels using Bank of Israel rates and keeps the original amount.
- **Duplicate cleanup.** Finds manual entries that sync also imported, with a restore option.
- **Installable web app.** Hebrew and English with full right-to-left layout, light and dark themes, and optional push notifications.
- **Read-only agent API.** Lets an AI assistant answer questions about your finances without access to bank connection data.

<div align="center">
<img src="docs/screenshots/mobile-dashboard.webp" alt="Dashboard on a phone" width="250">
<img src="docs/screenshots/mobile-insights.webp" alt="Insights on a phone" width="250">
<img src="docs/screenshots/mobile-savings.webp" alt="Savings goals on a phone" width="250">
<br><br>
<img src="docs/screenshots/desktop-insights.webp" alt="Insights with spending by category and daily spending momentum" width="800">
<br>
<sub>Screenshots use demo data.</sub>
</div>

## Quick start

You need [Docker](https://docs.docker.com/get-docker/) with Compose.

**1. Clone the repository**

```bash
git clone https://github.com/Eilon343/SmartFin.git
cd SmartFin
```

**2. Create a `.env` file in the project root**

```env
# Database: the two passwords must match
MYSQL_ROOT_PASSWORD=choose-a-password
DB_HOST=db
DB_PORT=3306
DB_USER=root
DB_PASSWORD=choose-a-password
DB_NAME=smartfin

# Required secrets
JWT_SECRET=
BANK_CREDENTIALS_KEY=

# Optional
GEMINI_API_KEY=
GOOGLE_CLIENT_ID=
```

Run this twice, once for each of the two required secrets:

```bash
openssl rand -hex 32
```

> [!IMPORTANT]
> Back up `BANK_CREDENTIALS_KEY`. If it is lost or changed, saved bank logins can't be decrypted and every account has to be reconnected.

**3. Create the database volume (once per machine)**

```bash
docker volume create smartfin_smartfin_mysql_data
```

**4. Start the app**

```bash
docker compose up -d --build db backend frontend
```

Open <http://localhost:8080> and sign up. To connect an account, go to **Settings** and find bank sync.

<details>
<summary><b>Try it with demo data</b></summary>

<br>

This adds a demo account with six months of history. Its login is at the top of [`db/seed_math_demo.sql`](db/seed_math_demo.sql). Use it only on a local install.

```bash
docker exec -i smartfin_db sh -c 'exec mysql -uroot -p"$MYSQL_ROOT_PASSWORD" smartfin' < db/seed_math_demo.sql
```

</details>

## Configuration

| Variable | Required | Purpose |
|---|:---:|---|
| `MYSQL_ROOT_PASSWORD`, `DB_*` | Yes | Database connection |
| `JWT_SECRET` | Yes | Signs login sessions |
| `BANK_CREDENTIALS_KEY` | Yes | Encrypts bank logins; must be 64 hex characters |
| `GEMINI_API_KEY` | No | Automatic categories ([get a key](https://aistudio.google.com/apikey)) |
| `GOOGLE_CLIENT_ID` | No | Google sign-in; rebuild the frontend after changing it |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | No | Push notifications; rebuild the frontend after changing the public key |
| `CORS_ORIGIN` | No | Allowed web origin; defaults to `http://localhost:8080` |

## Supported banks and cards

| Banks | Credit cards |
|---|---|
| Hapoalim, Leumi, Mizrahi, Discount, Mercantile, Otsar Hahayal, Beinleumi, Union, Massad, Yahav, Pagi | Isracard, Max, Visa Cal, Amex, Behatsdaa, Beyahad Bishvilha |

Sync is built on [israeli-bank-scrapers](https://github.com/eshaham/israeli-bank-scrapers). It signs in to the bank's website, so a change on their side can break a connection until the library is updated.

## How it works

```mermaid
flowchart LR
    Browser["Web app<br/>React"] --> Nginx["nginx<br/>:8080"]
    Nginx --> API["API and sync jobs<br/>Node + Express"]
    API --> DB[("MySQL 8")]
    API --> Banks["Banks and cards"]
    API --> Gemini["Gemini<br/>categories"]
    API --> BOI["Bank of Israel<br/>exchange rates"]
```

| Path | Contents |
|---|---|
| [`frontend/`](frontend) | React web app, built with Vite |
| [`backend/`](backend) | REST API, bank sync, forecasts and scheduled jobs |
| [`db/`](db) | Schema, migrations and demo data |
| [`nginx/`](nginx) | Static hosting and API proxy |
| [`tests/`](tests) | Automated tests |
| [`docs/`](docs) | Guides and design notes |

## Privacy and security

- Your data stays in your own database. Bank logins are encrypted with AES-256-GCM and never returned by the API.
- With Gemini enabled, descriptions of imported transactions are sent to Google so they can be categorized.
- Passwords are hashed with bcrypt, and sign-in attempts are rate limited.
- Compose publishes the app on port 8080 and MySQL on port 3307 on all network interfaces. Use a firewall or private network, and put HTTPS in front before any remote access.

## Development

Run the database in Docker and the app on your machine with Node 22.22.2 or later.

Create `backend/.env`. It overrides the root file:

```env
DB_HOST=localhost
DB_PORT=3307
CORS_ORIGIN=http://localhost:5173
```

Start the database:

```bash
docker compose up -d db
```

Start the API on port 3000:

```bash
cd backend && npm install && npx nodemon src/index.js
```

In another terminal, start the web app on port 5173:

```bash
cd frontend && npm install && npm run dev
```

Run the API and calculation tests, which use a mocked database (install the `backend` packages first):

```bash
cd tests && npm install && npm test
```

## Documentation

- [How every number is calculated](docs/CALCULATIONS.md)
- [Agent API](docs/AGENT_API.md)
- [Developer onboarding](docs/ONBOARDING.md)
- [What bank sync returns](docs/DATA_SOURCES.md)
