# C11 — Disposal forecloses two channels, and the tier decides the rest

D24 rules that the physical card is destroyed once the code is extracted. The owner reaffirmed it. **It has a
price, recorded here so nobody rediscovers it.** Section 6.1c has the detail.

**TCGplayer is foreclosed outright.** Its help article permits code cards *"attached to a physical card"*. It
prohibits promo codes *"not attached to a physical card"*. Without a physical card, TCGplayer is closed. This holds
regardless of the 1,254 code-card SKUs in its catalog. It holds regardless of this repo's join-and-emit
pipeline pointing at it.

**eBay's dispute defense is foreclosed.** Every digital-delivery dispute is a guaranteed loss plus a dispute
fee. **This is what C5 was written to solve, and C5's mechanism is gone.** Channel choice replaces it: a buylist
or an own storefront, with no marketplace dispute machinery to lose to. C6's replace-not-refund also replaces it.

**Every researched channel came back MARGINAL.** Six channel families were researched independently. The buy
side is closing too. The largest dedicated shop has shut its buylist, and a second shop buys no booster codes.
Their stock counts show a supply glut. Section 6 has the figures.

**THE OPERATING RULE IS THE TIER.** Premium codes (`pc_etb`, `etb`, `premium_collection`) are listed individually
or as named single-product lots. Booster and bulk codes go out in one undifferentiated wholesale submission.
`codes/products.py:is_premium` is that rule in code. D9's $0.40 threshold falls between the two populations.
Section 6.3 has the lanes.

**Delivery automation is NOT built, and should not be yet.** Section 6.3 gives the reason. Section 8, item 3,
names the experiment that would settle the plan.
