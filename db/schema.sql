create extension if not exists pgcrypto;

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  phone_number varchar(20) not null unique,
  google_refresh_token_enc text,
  google_access_token_enc text,
  token_expires_at timestamptz,
  auth_token_hash varchar(64),
  auth_token_expires_at timestamptz,
  google_timezone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_users_auth_token_hash on users (auth_token_hash);
create index if not exists idx_users_phone_number on users (phone_number);

create table if not exists handoff_tokens (
  id bigserial primary key,
  token_hash varchar(64) not null unique,
  raw_token_enc text,
  call_sid text,
  phone_number varchar(20) not null,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table if exists handoff_tokens
  add column if not exists raw_token_enc text;

alter table if exists handoff_tokens
  add column if not exists call_sid text;

create index if not exists idx_handoff_tokens_expires_at on handoff_tokens (expires_at);
create unique index if not exists idx_handoff_tokens_call_sid_unique
  on handoff_tokens (call_sid);

create table if not exists webhook_deliveries (
  id bigserial primary key,
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);

create index if not exists idx_webhook_deliveries_created_at on webhook_deliveries (created_at);
