package store

import (
	"regexp"
	"time"

	"starline/learning-api/internal/domain/learning"
)

var originalAccountID = regexp.MustCompile("^gh_[a-zA-Z0-9_]+$")

// Caller holds the store lock. An empty result means "do not prompt", including
// unknown identity, incomplete callback enrichment and stale follower snapshots.
func (s *MemoryStore) officialAccountToFollow(p learning.Principal) string {
	id := s.settings[wechatOfficialOriginal]
	if p.AuthMethod != "wechat" || !originalAccountID.MatchString(id) || s.settings[wechatOfficialAppIDKey] == "" {
		return ""
	}
	g, ok := s.guardianByID(p.GuardianID)
	if !ok || g.AccountStatus != "正常" || g.UnionID == "" || g.OpenID == "" {
		return ""
	}
	for _, f := range s.officialFollowers {
		if f.Subscribed && (f.UnionID == g.UnionID || f.UnionID == "") {
			return ""
		}
	}
	// A phone can be linked again from another WeChat account. Do not use
	// the new binding to infer the old session's subscription.
	if p.CustomerID != "" {
		c, err := s.customerByID(nil, p.CustomerID)
		if err != nil || c.open != g.OpenID {
			return ""
		}
	}
	// Successful full sync is logged in the same transaction. Logs are newest
	// first. Allow one missed daily interval after a worker restart.
	for _, event := range s.logs {
		switch event.Action {
		case "修改微信配置":
			return ""
		case "同步公众号关注者":
			at, err := time.ParseInLocation(time.DateTime, event.Time, time.Local)
			age := time.Since(at)
			if err != nil || age < 0 || age > 48*time.Hour {
				return ""
			}
			return id
		}
	}
	return ""
}
