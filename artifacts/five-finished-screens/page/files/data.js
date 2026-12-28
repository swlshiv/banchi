window.PICK = {
 "sketches": [
  {
   "id": "orders-head",
   "group": "Screens",
   "live": "live/orders-head-directed-8.html",
   "looks": [
    [
     "dark",
     "Your Look"
    ],
    [
     "light",
     "Light"
    ]
   ],
   "note": "Your real cards and photos. Buyers and sales are made up.",
   "pics": [
    {
     "src": "img/orders-head-directed-8-1.jpg",
     "label": "Orders",
     "state": "first",
     "look": "dark"
    },
    {
     "src": "img/orders-head-directed-8-2.jpg",
     "label": "The Walk",
     "state": "mid",
     "look": "dark"
    },
    {
     "src": "img/orders-head-directed-8-3.jpg",
     "label": "All Picked",
     "state": "done",
     "look": "dark"
    },
    {
     "src": "img/orders-head-directed-8-4.jpg",
     "label": "Light",
     "state": "mid",
     "look": "light"
    }
   ],
   "screen": "Orders",
   "title": "Pull every sold card in one flip",
   "fresh": "Orders stays one screen. Start Walk goes through each section once: the card in your hand stands between its two real neighbors, with who gets it. Space sells it and moves on, and U takes it back.",
   "against": "The walk shows only the copy it takes. Not Here skips a card but writes nothing to your stock.",
   "states": [
    [
     "first",
     "Orders"
    ],
    [
     "several",
     "The Walk Starts"
    ],
    [
     "mid",
     "Halfway"
    ],
    [
     "missing",
     "Not There"
    ],
    [
     "done",
     "All Picked"
    ],
    [
     "filter",
     "Filter"
    ],
    [
     "add",
     "Add Orders"
    ],
    [
     "refused",
     "A Refused Sale"
    ]
   ]
  },
  {
   "id": "pricing",
   "group": "Screens",
   "live": "live/pricing-directed-8.html",
   "looks": [
    [
     "dark",
     "Your Look"
    ],
    [
     "light",
     "Light"
    ]
   ],
   "note": "Your real cards and photos. Buyers and sales are made up.",
   "pics": [
    {
     "src": "img/pricing-directed-8-1.jpg",
     "label": "95 Wait",
     "state": "first",
     "look": "dark"
    },
    {
     "src": "img/pricing-directed-8-2.jpg",
     "label": "One Card",
     "state": "one",
     "look": "dark"
    },
    {
     "src": "img/pricing-directed-8-3.jpg",
     "label": "Before Send",
     "state": "ready",
     "look": "dark"
    },
    {
     "src": "img/pricing-directed-8-4.jpg",
     "label": "Light",
     "state": "first",
     "look": "light"
    }
   ],
   "screen": "Pricing",
   "title": "Settle 95 prices as walls of cards",
   "fresh": "The cards that need you stand in six groups of whole cards. One press settles a group into a thin strip with Undo. Press a card, and it opens in place with your price drawn across its 60 days.",
   "against": "The cards in a settled strip are small, and Hold on a card shows only when you point at it.",
   "states": [
    [
     "first",
     "95 Wait"
    ],
    [
     "one",
     "One Card"
    ],
    [
     "typed",
     "A Typed Price"
    ],
    [
     "many",
     "Two Groups Settled"
    ],
    [
     "ready",
     "Before Send"
    ],
    [
     "sent",
     "Sent"
    ],
    [
     "rows",
     "The Other 976"
    ]
   ]
  },
  {
   "id": "open-card",
   "group": "Screens",
   "live": "live/open-card-directed-8.html",
   "looks": [
    [
     "dark",
     "Your Look"
    ],
    [
     "light",
     "Light"
    ]
   ],
   "note": "Your real cards and photos. Buyers and sales are made up.",
   "pics": [
    {
     "src": "img/open-card-directed-8-1.jpg",
     "label": "7 Copies",
     "state": "first",
     "look": "dark"
    },
    {
     "src": "img/open-card-directed-8-2.jpg",
     "label": "After a Sale",
     "state": "sold",
     "look": "dark"
    },
    {
     "src": "img/open-card-directed-8-3.jpg",
     "label": "Price History",
     "state": "price",
     "look": "dark"
    },
    {
     "src": "img/open-card-directed-8-4.jpg",
     "label": "Light",
     "state": "first",
     "look": "light"
    }
   ],
   "screen": "One Card",
   "title": "See each copy where it stands in the box",
   "fresh": "Each copy is a gap in its section, with the two real cards beside it under a large card number. You sell it, move it or retire it right there.",
   "against": "Up to 7 copies stand side by side. From 8 on they become rows, and that reads as a second layout.",
   "states": [
    [
     "first",
     "7 Copies"
    ],
    [
     "sold",
     "After a Sale"
    ],
    [
     "price",
     "Price History"
    ],
    [
     "many",
     "16 Copies"
    ],
    [
     "box",
     "Manage Box"
    ],
    [
     "search",
     "A Search"
    ]
   ]
  },
  {
   "id": "capture-setup",
   "group": "Screens",
   "live": "live/capture-setup-directed-8.html",
   "looks": [
    [
     "dark",
     "Your Look"
    ],
    [
     "light",
     "Light"
    ]
   ],
   "note": "Your real cards and photos. Buyers and sales are made up.",
   "pics": [
    {
     "src": "img/capture-setup-directed-8-1.jpg",
     "label": "Running",
     "state": "running",
     "look": "dark"
    },
    {
     "src": "img/capture-setup-directed-8-2.jpg",
     "label": "Stopped",
     "state": "stopped",
     "look": "dark"
    },
    {
     "src": "img/capture-setup-directed-8-3.jpg",
     "label": "Ready",
     "state": "ready",
     "look": "dark"
    },
    {
     "src": "img/capture-setup-directed-8-4.jpg",
     "label": "Light",
     "state": "running",
     "look": "light"
    }
   ],
   "screen": "Capture",
   "title": "Next card, camera, saved, in one line",
   "fresh": "The next card number and the last saved one stand in very large type on each side of the camera. A stop colors the frame and says in one bar what to do, and it covers nothing.",
   "against": "In a window under 1280 wide the motion meter is hidden. Recent mixes this run with older cards of the box, told apart by gray numbers.",
   "states": [
    [
     "off",
     "Camera Off"
    ],
    [
     "choose",
     "Choose a Box"
    ],
    [
     "ready",
     "Ready"
    ],
    [
     "running",
     "Running"
    ],
    [
     "stopped",
     "Stopped"
    ],
    [
     "section-stop",
     "A New Section"
    ],
    [
     "missed",
     "A Missed Card"
    ]
   ]
  },
  {
   "id": "side-job",
   "group": "Screens",
   "live": "live/side-job-directed-8.html",
   "looks": [
    [
     "dark",
     "Your Look"
    ],
    [
     "light",
     "Light"
    ]
   ],
   "note": "Your real cards and photos. Buyers and sales are made up.",
   "pics": [
    {
     "src": "img/side-job-directed-8-1.jpg",
     "label": "Add Orders",
     "state": "orders",
     "look": "dark"
    },
    {
     "src": "img/side-job-directed-8-2.jpg",
     "label": "Hold a Card",
     "state": "hold",
     "look": "dark"
    },
    {
     "src": "img/side-job-directed-8-3.jpg",
     "label": "A Box",
     "state": "box",
     "look": "dark"
    },
    {
     "src": "img/side-job-directed-8-4.jpg",
     "label": "Light",
     "state": "orders",
     "look": "light"
    }
   ],
   "screen": "Side Jobs",
   "title": "What a press opens stays with the press",
   "fresh": "Fetch orders, hold a card, move or delete a box: each opens in the page, joined to its press by one outline. It turns red round the photos when there is no Undo. Nothing comes in from the side.",
   "against": "Judge only what opens: the pages behind it are plain stand-ins. Two cards, Vilemaw and one Rift Herald, have no whole photo in your store, so they look cut.",
   "states": [
    [
     "rest",
     "At Rest"
    ],
    [
     "orders",
     "Add Orders"
    ],
    [
     "hold",
     "Hold a Card"
    ],
    [
     "cost",
     "Paid Reads"
    ],
    [
     "move",
     "Move a Box"
    ],
    [
     "delete",
     "Delete a Box"
    ],
    [
     "signin",
     "Sign In"
    ]
   ]
  }
 ],
 "questions": [
  {
   "id": "q-next-buyer",
   "ask": "After a buyer's last card, how should your number keys wait?",
   "why": "Orders moves on to the next buyer by itself. A key pressed too soon would sell a card of the wrong buyer.",
   "guess": "wait",
   "options": [
    {
     "key": "wait",
     "label": "Wait 1.2 seconds",
     "how": "The keys do nothing for a moment, then work as always."
    },
    {
     "key": "arm",
     "label": "First press only wakes them",
     "how": "No waiting, but the first number after each buyer sells nothing."
    }
   ]
  },
  {
   "id": "q-neighbors",
   "ask": "With only one or two copies, how large should the neighbors be?",
   "why": "On Orders the card you sell already shows large. Its neighbors can use the free room, or stay a small row.",
   "guess": "large",
   "options": [
    {
     "key": "large",
     "label": "Large",
     "how": "You see the cards beside it at a glance."
    },
    {
     "key": "small",
     "label": "Small row",
     "how": "The same row as for a card with many copies."
    }
   ]
  }
 ]
};
