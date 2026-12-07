// MEMBER MANAGEMENT POLICY (docs/cockpit2/V2_2_MEMBERS.md). The owner identity the `members` Function trusts.
//
// OWNER_UID is the SAME literal as firestore.rules owner() (guard test: functions/members-policy.test.js). It is the only
// account that may invite, resend, revoke, suspend, reinstate, list or copy a link. To rotate the owner: change this
// literal AND firestore.rules owner() together, then deploy rules and functions. SELF-HOSTERS: the shipped value is a
// placeholder that matches no account (fail-closed); put your own uid here and in firestore.rules (docs/INSTALL.md).
const OWNER_UID = 'REPLACE_WITH_OWNER_UID'

module.exports = Object.freeze({ OWNER_UID })
