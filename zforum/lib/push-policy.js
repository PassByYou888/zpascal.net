// Z 系推送许可协议：版本与用户同意状态判定（前后端共用口径）
const PUSH_POLICY_VERSION = '2026-12-26-v1';
const PUSH_POLICY_TITLE = 'Z 系推送许可协议';

function agreementInfo(user) {
  const acceptedVersion = String((user && user.pushAgreementVersion) || '');
  const acceptedAt = String((user && user.pushAgreementAt) || '');
  return {
    requiredVersion: PUSH_POLICY_VERSION,
    title: PUSH_POLICY_TITLE,
    acceptedVersion,
    acceptedAt,
    accepted: acceptedVersion === PUSH_POLICY_VERSION
  };
}

function hasAcceptedAgreement(user) {
  return agreementInfo(user).accepted;
}

module.exports = { PUSH_POLICY_VERSION, PUSH_POLICY_TITLE, agreementInfo, hasAcceptedAgreement };