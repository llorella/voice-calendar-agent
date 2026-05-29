import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildConversationRelayTwiml,
  buildOnboardingTwiml,
  buildReauthTwiml,
} from "../src/utils/twiml";

test("conversation TwiML connects ConversationRelay with escaped parameters", () => {
  const xml = buildConversationRelayTwiml({
    websocketUrl: "wss://example.test/conversation?x=1&name=<caller>",
    sessionToken: `tok"en&1`,
    welcomeGreeting: "Hi <there> & welcome",
  });

  assert.match(xml, /<ConversationRelay/);
  assert.match(xml, /ttsProvider="google"/);
  assert.match(xml, /transcriptionProvider="deepgram"/);
  assert.match(xml, /<Parameter name="sessionToken"/);
  assert.match(xml, /tok&quot;en&amp;1/);
  assert.match(xml, /Hi &lt;there&gt; &amp; welcome/);
  assert.doesNotMatch(xml, /<caller>/);
});

test("onboarding and reauth TwiML give browser registration recovery paths", () => {
  const registerUrl = "https://example.test/register";

  const onboarding = buildOnboardingTwiml(registerUrl);
  assert.match(onboarding, /first time calling/);
  assert.match(onboarding, /<Hangup \/>/);
  assert.match(onboarding, new RegExp(registerUrl));

  const reauth = buildReauthTwiml(registerUrl);
  assert.match(reauth, /needs to be refreshed/);
  assert.match(reauth, /<Hangup \/>/);
  assert.match(reauth, new RegExp(registerUrl));
});
