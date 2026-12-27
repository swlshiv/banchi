# A week or month with no sales on the Sales chart

Page item 304. Informed designer. All figures are made up. December is drawn as a full month.

1. **`empty-bar.html`: an empty bar.** The week keeps its place and its date, over the thin gray line that the chart draws today for a current week with no sales. Gain: equal space is equal time, and nothing new to learn. Loss: more columns. Owner grant: yes, it changes D217.
2. **`left-out.html`: as today.** Gain: the shortest chart. Loss: two bars side by side can be weeks apart, and nothing says so.
3. **`marked-gap.html`: a small mark.** A dotted line and "1 week, no sales" stand between the two bars. The tip gives the dates. Gain: it says what is missing in little room. Loss: a second kind of thing in the chart, and the dates need a pointer. Owner grant: yes, it changes D217.

**Ten empty in a row.** The empty bar adds ten columns of 76 px or more, so the chart scrolls sideways and opens at its newest end. Left out looks the same as one missing week. The mark keeps its 52 px and says "10 weeks, no sales". The chart shows weeks only for a period of 60 days or less, so a gap that long is a gap of months.

**Pick: the empty bar.** It shows the date with no pointer and uses a bar the chart has already. Draw it only between the first and the last sale, so no empty months stand in front.

**The tip.** A bar's tip today is the browser's own `title` ("3 orders"). Both new options draw the kit's dark tip (`.bn-icon-tip`), with the words that `title` would give for the empty bar.
