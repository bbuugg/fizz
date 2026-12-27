/** 静态原生节点；事件绑定在 index.js 中，不使用 HTML 字符串解析。 */
export default [
  [
    "header",
    {
      "class": "topbar"
    },
    [
      [
        "div",
        {
          "class": "topbar-inner"
        },
        [
          [
            "div",
            {
              "class": "topbar-right"
            },
            [
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn",
                  "id": "soundBtn"
                },
                [
                  "🔊 音效"
                ]
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "toolbar"
    },
    [
      [
        "div",
        {
          "class": "tool-group",
          "id": "suitGroup"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn active",
              "data-suits": "1"
            },
            [
              "初级·单色 ♠"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "data-suits": "2"
            },
            [
              "中级·双色 ♠♥"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "data-suits": "4"
            },
            [
              "高级·四色 ♠♥♣♦"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "hud-strip"
        },
        [
          [
            "span",
            {},
            [
              "得分",
              [
                "b",
                {
                  "id": "scoreVal"
                },
                [
                  "500"
                ]
              ]
            ]
          ],
          [
            "span",
            {},
            [
              "步数",
              [
                "b",
                {
                  "id": "movesVal"
                },
                [
                  "0"
                ]
              ]
            ]
          ],
          [
            "span",
            {},
            [
              "用时",
              [
                "b",
                {
                  "id": "timeVal"
                },
                [
                  "00:00"
                ]
              ]
            ]
          ],
          [
            "span",
            {},
            [
              "已收",
              [
                "b",
                {
                  "id": "doneVal"
                },
                [
                  "0/8"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "tool-group"
        },
        [
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "undoBtn",
              "disabled": ""
            },
            [
              "↶ 撤销"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "redoBtn",
              "disabled": ""
            },
            [
              "↷ 重做"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "hintBtn"
            },
            [
              "💡 提示"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "replayBtn",
              "title": "重新挑战当前这副牌"
            },
            [
              "重玩本局"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "pill-btn",
              "id": "newBtn"
            },
            [
              "新开一局"
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "main",
    {
      "class": "table-wrap"
    },
    [
      [
        "div",
        {
          "class": "tableau",
          "id": "tableau"
        },
        []
      ]
    ]
  ],
  [
    "div",
    {
      "class": "deck-dock"
    },
    [
      [
        "div",
        {
          "class": "completed-pile",
          "id": "completedPile",
          "title": "已收齐的 K→A 同花套牌"
        },
        []
      ],
      [
        "div",
        {
          "class": "stock-pile",
          "id": "stockPile",
          "title": "点击发一轮新牌（10 张）"
        },
        []
      ]
    ]
  ],
  [
    "div",
    {
      "id": "dragLayer"
    },
    []
  ],
  [
    "div",
    {
      "id": "fxLayer"
    },
    []
  ],
  [
    "div",
    {
      "class": "win-mask",
      "id": "winMask"
    },
    [
      [
        "canvas",
        {
          "id": "winCanvas"
        },
        []
      ],
      [
        "div",
        {
          "class": "win-card"
        },
        [
          [
            "div",
            {
              "class": "win-title"
            },
            [
              "🎉 恭喜通关！"
            ]
          ],
          [
            "div",
            {
              "class": "win-desc",
              "id": "winDesc"
            },
            [
              "8 套 K→A 全部收齐！"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "win-btn",
              "id": "winAgainBtn"
            },
            [
              "再来一局"
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "div",
    {
      "class": "toast",
      "id": "toast"
    },
    []
  ]
]
