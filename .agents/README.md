# Agent skills

Marketing skills from [coreyhaines31/marketingskills](https://github.com/coreyhaines31/marketingskills), installed with the [skills CLI](https://github.com/vercel-labs/skills). The files live in `skills/` here and are linked into `.claude/skills/` for Claude Code; `skills-lock.json` at the repo root pins each one.

Every installed skill's description is loaded into each agent session, so only the skills we use now are installed. Most skills read our positioning from `.agents/product-marketing.md`, which the `product-marketing` skill writes.

## Installed

| Area                    | Skills                                                                   |
| ----------------------- | ------------------------------------------------------------------------ |
| Groundwork              | `product-marketing`, `marketing-plan`, `marketing-ideas`                 |
| Site and copy           | `copywriting`, `copy-editing`, `signup`, `onboarding`                    |
| Launch                  | `launch`, `directory-submissions`                                        |
| SEO and the marketplace | `programmatic-seo`, `seo-audit`, `schema`, `site-architecture`, `ai-seo` |
| Community and content   | `community-marketing`, `social`, `video`, `image`, `content-strategy`    |
| Research                | `customer-research`, `competitors`, `competitor-profiling`               |
| Growth                  | `free-tools`                                                             |

## Later

Install these when we reach the stage in the second column:

| Skill                                                      | When                                       |
| ---------------------------------------------------------- | ------------------------------------------ |
| `pricing`, `paywalls`                                      | We charge for the hosted app               |
| `churn-prevention`                                         | Paying users can cancel                    |
| `analytics`, `ab-testing`, `cro`                           | The hosted app has traffic worth measuring |
| `emails`                                                   | We send lifecycle email                    |
| `referrals`                                                | Users invite users                         |
| `influencer-marketing`                                     | We work with maker YouTubers               |
| `link-building`                                            | Rankings stall on authority                |
| `ads`, `ad-creative`, `conversion-tracking`, `attribution` | We run paid ads                            |
| `marketing-psychology`                                     | We work on pricing and upgrade moments     |
| `marketing-loops`                                          | Channels run often enough to automate      |
| `reverse-engineer-marketing`                               | We study how a competitor grew             |

```bash
npx skills add coreyhaines31/marketingskills -s pricing -a claude-code -a codex -y
```

## Not for us

B2B sales and channels we don't have: `cold-email`, `prospecting`, `sales-enablement`, `revops`, `events`, `public-relations`, `co-marketing`, `offers`, `lead-magnets`, `popups`, `aso`, `sms`, `marketing-council`.
