-- Run by `npm run db:reset` (scripts/db-tools.js) in ONE transaction, so it is safe while the backend runs:
-- the background workers see either all the old data or none of it. DELETE (not TRUNCATE, which commits on its own).
-- DELETE lines for tables that don't exist in this database are skipped by db-tools.js.
-- AUTO_INCREMENT counters are kept on purpose: ids are never reused, so an old login token can't match a new account.
-- Kept: interests, legal_documents, esim_plans, migrations, and the admin accounts.
SET SESSION lock_wait_timeout = 30;
SET SESSION innodb_lock_wait_timeout = 30;
SET FOREIGN_KEY_CHECKS = 0;
START TRANSACTION;
DELETE FROM `trip_idea_votes`;
DELETE FROM `trip_ideas`;
DELETE FROM `trip_tips`;
DELETE FROM `trip_chat_reads`;
DELETE FROM `trip_messages`;
DELETE FROM `trip_expenses`;
DELETE FROM `trip_activities`;
DELETE FROM `trip_invitations`;
DELETE FROM `trip_members`;
DELETE FROM `trips`;
DELETE FROM `organization_program_chat_reads`;
DELETE FROM `organization_program_messages`;
DELETE FROM `organization_program_documents`;
DELETE FROM `program_payments`;
DELETE FROM `organization_bookings`;
DELETE FROM `program_accommodations`;
DELETE FROM `program_accommodation_groups`;
DELETE FROM `organization_programs`;
DELETE FROM `favorites`;
DELETE FROM `notifications`;
DELETE FROM `device_tokens`;
DELETE FROM `media`;
DELETE FROM `partner_clicks`;
DELETE FROM `token_purchases`;
DELETE FROM `core_sync_outbox`;
DELETE FROM `refresh_tokens`;
DELETE FROM `user_interests`;
-- Keep the admin accounts (they are only created when the API starts) but unlink them from the cleared TravelerCore;
-- they link again on their next sign-in.
DELETE FROM `users` WHERE `role` <> 'admin';
UPDATE `users` SET `traveler_core_subject` = NULL, `traveler_core_profile_version` = NULL;
COMMIT;
SET FOREIGN_KEY_CHECKS = 1;
