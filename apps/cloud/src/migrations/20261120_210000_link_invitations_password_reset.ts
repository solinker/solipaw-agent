import { MigrateUpArgs, sql } from '@payloadcms/db-postgres'
import type { MigrationEffect } from '../services/database-schema'

// The previous release reads the email-invitation columns and tables this one removes.
export const effect: MigrationEffect = {
  compatible: false,
  deletes: '删除尚未注册的邮件邀请、邀请投递与提醒记录、提醒退订偏好；审核中与顺延中的邀请奖励改为不发。',
}

/**
 * 登录注册与邀请精简（2026-11-20 用户决定，docs/invitations.md）：
 * - 邀请只留专属链接：一行就是一个通过链接注册的好友。删除邮件邀请的凭证、投递、提醒与退订（`solinker_invitation_*`、
 *   `solinker_email_preferences`）；尚未注册的邮件邀请一并删除，已注册的保留，好友邮箱从 `users` 读。
 * - 防刷“命中就不发”：`reward_denied_reason` 是 `device`（设备与邀请人相同、已为同一邀请人领过奖或没有机器标识）或
 *   `limit`（邀请人 30 天内已得 10 次）。原来审核中、顺延中的奖励按新规则记为不发。
 * - 验证链接只验证邮箱：去掉激活会话的复用记录 `activated_at`、`activation_session_id`。
 * - Google 登录不再接收邀请凭证，也不在登录页预先做人机验证：去掉 `invitation_token`、`registration_verified`。
 * - 找回密码：`solinker_password_resets` 记每个账号近 24 小时的发送时间（冷却与每日上限）；链接令牌的摘要存在
 *   `users.reset_password_token`，由 Payload 的 resetPassword 校验。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
  DROP TABLE "solinker_invitation_reminders";
  DROP TABLE "solinker_invitation_delivery_attempts";
  DROP TABLE "solinker_email_preferences";
  DELETE FROM "solinker_invitations" WHERE "invitee_id" IS NULL;
  ALTER TABLE "solinker_invitations" ADD COLUMN "reward_denied_reason" varchar(16)
    CONSTRAINT "solinker_invitations_reward_denied_reason_check" CHECK ("reward_denied_reason" IN ('device', 'limit'));
  UPDATE "solinker_invitations" SET "reward_denied_reason" = CASE WHEN "reward_held_at" IS NOT NULL THEN 'device' ELSE 'limit' END
    WHERE "rewarded_at" IS NULL AND ("reward_held_at" IS NOT NULL OR "reward_deferred_at" IS NOT NULL);
  UPDATE "solinker_invitations" SET "created_at" = "registered_at";
  ALTER TABLE "solinker_invitations" DROP CONSTRAINT "solinker_invitations_check2";
  ALTER TABLE "solinker_invitations"
    DROP COLUMN "invited_email", DROP COLUMN "token_hash", DROP COLUMN "delivery_status",
    DROP COLUMN "delivery_attempt_id", DROP COLUMN "last_attempt_at", DROP COLUMN "sent_at",
    DROP COLUMN "registered_at", DROP COLUMN "expires_at", DROP COLUMN "email_suppressed",
    DROP COLUMN "released_at", DROP COLUMN "source", DROP COLUMN "reward_deferred_at",
    DROP COLUMN "reward_held_at", DROP COLUMN "reward_hold_reason", DROP COLUMN "reward_hold_cleared_at",
    ALTER COLUMN "invitee_id" SET NOT NULL;
  ALTER TABLE "solinker_registration_verifications" DROP COLUMN "activated_at", DROP COLUMN "activation_session_id";
  ALTER TABLE "solinker_google_logins" DROP COLUMN "invitation_token", DROP COLUMN "registration_verified";
  CREATE TABLE "solinker_password_resets" (
    "user_id" integer PRIMARY KEY REFERENCES "users"("id") ON DELETE CASCADE,
    "send_attempts" bigint[] NOT NULL
  );
  UPDATE "users" SET "reset_password_token" = NULL, "reset_password_expiration" = NULL;
  UPDATE public.solinker_schema SET version = '20261120_210000_link_invitations_password_reset' WHERE id = 1;
  `)
}

export async function down(): Promise<void> {
  throw new Error('删除的邮件邀请与提醒记录没有保留，无法还原，请从部署前的备份还原。')
}
