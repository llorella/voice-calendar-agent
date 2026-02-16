import { Router } from "express";
import { config } from "../config";
import {
  clearOAuthToken,
  findUserByOAuthTokenHash,
  storeGoogleTokens,
} from "../db/users";
import { issueOAuthLink } from "../services/authLinks";
import { encryptSecret, sha256Hex } from "../services/crypto";
import {
  buildGoogleAuthUrl,
  exchangeCodeForTokens,
} from "../services/oauth";

function renderHtml(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      :root { color-scheme: light; }
      body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 2rem; background: #f7f7f7; color: #111; }
      .card { max-width: 560px; margin: 2rem auto; background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 1.25rem; }
      .btn { display: inline-block; background: #0a66c2; color: #fff; text-decoration: none; border-radius: 8px; padding: 0.7rem 1rem; font-weight: 600; }
      p { line-height: 1.5; }
    </style>
  </head>
  <body>
    <main class="card">
      ${body}
    </main>
  </body>
</html>`;
}

export function createAuthRouter(): Router {
  const router = Router();

  router.get("/register", (_req, res) => {
    res.send(
      renderHtml(
        "Register — Voice Calendar Assistant",
        `<h1>Voice Calendar Assistant</h1>
         <p>Enter your phone number to connect your Google Calendar. Use E.164 format (e.g. +15551234567).</p>
         <form method="POST" action="/register">
           <input
             type="tel"
             name="phone"
             placeholder="+15551234567"
             required
             style="width:100%;padding:0.6rem;border:1px solid #ccc;border-radius:6px;font-size:1rem;margin-bottom:1rem;box-sizing:border-box;"
           />
           <button type="submit" class="btn" style="border:none;cursor:pointer;width:100%;text-align:center;">
             Connect Google Calendar
           </button>
         </form>`
      )
    );
  });

  router.post("/register", async (req, res, next) => {
    try {
      const phone = String(req.body.phone ?? "").trim();

      if (!phone || !/^\+[1-9]\d{6,14}$/.test(phone)) {
        res.status(400).send(
          renderHtml(
            "Invalid phone number",
            `<h1>Invalid phone number</h1>
             <p>Please enter a valid phone number in E.164 format (e.g. +15551234567).</p>
             <a class="btn" href="/register">Try again</a>`
          )
        );
        return;
      }

      const authUrl = await issueOAuthLink(phone);
      res.redirect(authUrl);
    } catch (error) {
      next(error);
    }
  });

  router.get("/auth", async (req, res, next) => {
    try {
      const token = String(req.query.token ?? "").trim();
      if (!token) {
        res.status(400).send(renderHtml("Invalid link", "<h1>Invalid link</h1><p>This link is missing a token.</p>"));
        return;
      }

      const tokenHash = sha256Hex(token);
      const user = await findUserByOAuthTokenHash(tokenHash);

      if (!user) {
        res.status(400).send(
          renderHtml(
            "Expired link",
            "<h1>Link expired</h1><p>Please call the assistant again to receive a new secure link.</p>"
          )
        );
        return;
      }

      const authUrl = buildGoogleAuthUrl(token);

      res.send(
        renderHtml(
          "Connect Google Calendar",
          `<h1>Connect Google Calendar</h1>
           <p>This secure link expires after 15 minutes. Continue to Google to grant calendar access.</p>
           <a class="btn" href="${authUrl}">Connect Google Calendar</a>`
        )
      );
    } catch (error) {
      next(error);
    }
  });

  router.get("/auth/callback", async (req, res, next) => {
    try {
      const code = String(req.query.code ?? "").trim();
      const state = String(req.query.state ?? "").trim();

      if (!code || !state) {
        res.status(400).send(
          renderHtml("Invalid callback", "<h1>Invalid callback</h1><p>Missing authorization code or state.</p>")
        );
        return;
      }

      const tokenHash = sha256Hex(state);
      const user = await findUserByOAuthTokenHash(tokenHash);

      if (!user) {
        res.status(400).send(
          renderHtml(
            "Expired link",
            "<h1>Link expired</h1><p>Please call the assistant again to receive a new secure link.</p>"
          )
        );
        return;
      }

      const tokens = await exchangeCodeForTokens(code);

      if (!tokens.refreshToken && !user.google_refresh_token_enc) {
        res.status(400).send(
          renderHtml(
            "Authorization failed",
            "<h1>Authorization failed</h1><p>Google did not return a refresh token. Please call again and retry.</p>"
          )
        );
        return;
      }

      await storeGoogleTokens({
        userId: user.id,
        refreshTokenEnc: tokens.refreshToken
          ? encryptSecret(tokens.refreshToken)
          : undefined,
        accessTokenEnc: tokens.accessToken ? encryptSecret(tokens.accessToken) : undefined,
        accessTokenExpiresAt: tokens.expiryDate,
      });

      await clearOAuthToken(user.id);

      res.send(
        renderHtml(
          "Connected",
          `<h1>You're all set</h1>
           <p>Your Google Calendar is now connected.</p>
           <p>Call the number again to start using your voice assistant.</p>
           <p style="color:#555; font-size:0.9rem;">Connected to ${config.BASE_URL}</p>`
        )
      );
    } catch (error) {
      next(error);
    }
  });

  return router;
}
