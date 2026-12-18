CREATE TABLE households (
 id uuid PRIMARY KEY, version int NOT NULL DEFAULT 0,
 settings jsonb NOT NULL DEFAULT '{"budget":0,"blocked":[],"substitute":false,"pause":""}', items jsonb NOT NULL DEFAULT '[]'
);
CREATE TABLE members (
 id uuid PRIMARY KEY, home uuid NOT NULL REFERENCES households ON DELETE CASCADE,
 nickname text NOT NULL, role text NOT NULL CHECK(role IN ('owner','buyer','member')),
 identity_hash text UNIQUE
);
CREATE TABLE tickets (
 digest text PRIMARY KEY, home uuid REFERENCES households ON DELETE CASCADE,
 role text NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE sessions (
 digest text PRIMARY KEY, member uuid NOT NULL REFERENCES members ON DELETE CASCADE,
 expires timestamptz NOT NULL
);
CREATE TABLE receipts (
 member uuid REFERENCES members ON DELETE CASCADE, request_id uuid,
 fingerprint text NOT NULL, PRIMARY KEY(member,request_id)
);
