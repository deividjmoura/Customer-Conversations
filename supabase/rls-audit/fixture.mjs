import { Client } from "pg";

const c = new Client({ host: "127.0.0.1", port: 55432, user: "user", database: process.env.CC_AUDIT_DB ?? "cc_audit" });
await c.connect();

await c.query("delete from legal_acceptances");
await c.query("delete from organization_invitations");
await c.query("delete from customer_notes");
await c.query("delete from messages");
await c.query("delete from conversations");
await c.query("delete from customers");
await c.query("delete from whatsapp_connections");
await c.query("delete from sellers");
await c.query("delete from profiles");
await c.query("delete from auth.users");
await c.query("delete from conversation_tag_links");
await c.query("delete from conversation_tags");
await c.query("delete from quick_replies");
await c.query("delete from organizations");

const orgA = (await c.query("insert into organizations (name, slug) values ('Org A','org-a') returning id")).rows[0].id;
const orgB = (await c.query("insert into organizations (name, slug) values ('Org B','org-b') returning id")).rows[0].id;

const uidA = "11111111-1111-1111-1111-111111111111";
const uidB = "22222222-2222-2222-2222-222222222222";

// O trigger on_auth_user_created cria o profile após confirmação do e-mail.
await c.query("insert into auth.users (id, email, email_confirmed_at) values ($1,'admin-a@x',now()),($2,'admin-b@x',now())", [uidA, uidB]);
// Garante role admin e org correta (e limpa as orgs auto-provisionadas pelo trigger).
await c.query("update profiles set organization_id = $2::uuid, role='admin' where id = $1", [uidA, orgA]);
await c.query("update profiles set organization_id = $2::uuid, role='admin' where id = $1", [uidB, orgB]);
await c.query("update organizations set owner_user_id = $2::uuid where id = $1", [orgA, uidA]);
await c.query("update organizations set owner_user_id = $2::uuid where id = $1", [orgB, uidB]);
await c.query("delete from organizations where id not in ($1, $2)", [orgA, orgB]);

const sellerA = (await c.query("insert into sellers (organization_id, name, phone, active) values ($1,'Seller A','+554790000001',true) returning id", [orgA])).rows[0].id;
const sellerAInactive = (await c.query("insert into sellers (organization_id, name, phone, active) values ($1,'Seller A Inactive','+554790000002',false) returning id", [orgA])).rows[0].id;
const sellerB = (await c.query("insert into sellers (organization_id, name, phone, active) values ($1,'Seller B','+554790000003',true) returning id", [orgB])).rows[0].id;

const connA = (await c.query("insert into whatsapp_connections (organization_id, seller_id, phone_number, account_type, connection_status, auto_connect) values ($1,$2,'+554790000001','business','connected',true) returning id", [orgA, sellerA])).rows[0].id;
const connB = (await c.query("insert into whatsapp_connections (organization_id, seller_id, phone_number, account_type, connection_status, auto_connect) values ($1,$2,'+554790000003','business','connected',true) returning id", [orgB, sellerB])).rows[0].id;

const custA = (await c.query("insert into customers (organization_id, name, phone_number) values ($1,'+554791111111','+554791111111') returning id", [orgA])).rows[0].id;
const custB = (await c.query("insert into customers (organization_id, name, phone_number) values ($1,'Customer B','+554792222222') returning id", [orgB])).rows[0].id;

const convA = (await c.query("insert into conversations (organization_id, customer_id, seller_id, whatsapp_connection_id, status) values ($1,$2,$3,$4,'open') returning id", [orgA, custA, sellerA, connA])).rows[0].id;
const convB = (await c.query("insert into conversations (organization_id, customer_id, seller_id, whatsapp_connection_id, status) values ($1,$2,$3,$4,'open') returning id", [orgB, custB, sellerB, connB])).rows[0].id;
// Inconsistência deliberada: todos os IDs têm FK válida, mas a conversa A
// aponta para uma conexão que pertence à organização B.
const convAWithForeignConnection = (await c.query(
  "insert into conversations (organization_id, customer_id, seller_id, whatsapp_connection_id, status) values ($1,$2,$3,$4,'open') returning id",
  [orgA, custA, sellerA, connB],
)).rows[0].id;

await c.query("insert into messages (organization_id, conversation_id, external_message_id, direction, message_type, content, sender_name, sent_at, source) values ($1,$2,'ext-a1','inbound','text','Olá A','Cliente',now(),'live')", [orgA, convA]);
await c.query("insert into messages (organization_id, conversation_id, external_message_id, direction, message_type, content, sender_name, sent_at, source) values ($1,$2,'ext-b1','inbound','text','Olá B','Cliente',now(),'live')", [orgB, convB]);

const tagA = (await c.query("insert into conversation_tags (organization_id, name, color) values ($1,'Tag A','rose') returning id", [orgA])).rows[0].id;
const tagB = (await c.query("insert into conversation_tags (organization_id, name, color) values ($1,'Tag B','violet') returning id", [orgB])).rows[0].id;
await c.query("insert into conversation_tag_links (organization_id, conversation_id, tag_id) values ($1,$2,$3)", [orgA, convA, tagA]);
await c.query("insert into conversation_tag_links (organization_id, conversation_id, tag_id) values ($1,$2,$3)", [orgB, convB, tagB]);

const qrA = (await c.query("insert into quick_replies (organization_id, shortcut, content, created_by) values ($1,'ola','Olá!',$2) returning id", [orgA, uidA])).rows[0].id;
const qrB = (await c.query("insert into quick_replies (organization_id, shortcut, content, created_by) values ($1,'ola','Olá!',$2) returning id", [orgB, uidB])).rows[0].id;

const noteA = (await c.query("insert into customer_notes (organization_id, customer_id, author_id, content) values ($1,$2,$3,'Nota A') returning id", [orgA, custA, uidA])).rows[0].id;
const noteB = (await c.query("insert into customer_notes (organization_id, customer_id, author_id, content) values ($1,$2,$3,'Nota B') returning id", [orgB, custB, uidB])).rows[0].id;

console.log(JSON.stringify({ orgA, orgB, uidA, uidB, sellerA, sellerAInactive, sellerB, connA, connB, custA, custB, convA, convB, convAWithForeignConnection, tagA, tagB, qrA, qrB, noteA, noteB }, null, 2));
await c.end();
