# Looper App

## Spustenie aplikácie

Aplikácia **MUSÍ** bežať cez HTTP server kvôli CORS politike prehliadača (AudioWorklet vyžaduje HTTP/HTTPS protokol).

### Spôsob 1: Použitie Node.js servera

1. Otvorte terminál v priečinku `looper-app`
2. Spustite:
   ```bash
   node server.js
   ```
3. Otvorte prehliadač a prejdite na: `http://localhost:8000`

### Spôsob 2: Použitie Python servera

1. Otvorte terminál v priečinku `looper-app`
2. Spustite:
   ```bash
   # Python 3
   python -m http.server 8000
   
   # alebo Python 2
   python -m SimpleHTTPServer 8000
   ```
3. Otvorte prehliadač a prejdite na: `http://localhost:8000`

### Spôsob 3: Použitie VS Code Live Server

1. Nainštalujte rozšírenie "Live Server" vo VS Code
2. Kliknite pravým tlačidlom na `index.html`
3. Vyberte "Open with Live Server"

## Poznámka

**NIKDY** neotvárajte `index.html` priamo z file systému (dvojitým kliknutím). Prehliadač to zablokuje kvôli CORS politike a tlačidlá nebudú fungovať.




