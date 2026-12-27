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
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "top-btn icon",
                  "id": "themeToggle",
                  "title": "切换日间/夜间模式"
                },
                []
              ]
            ]
          ]
        ]
      ]
    ]
  ],
  [
    "main",
    {
      "class": "wrap"
    },
    [
      [
        "section",
        {
          "class": "stage-col"
        },
        [
          [
            "div",
            {
              "class": "level-bar"
            },
            [
              [
                "div",
                {
                  "class": "lvl-nav"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "nav-btn",
                      "id": "prevBtn",
                      "title": "上一关"
                    },
                    [
                      "‹"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "lvl-title",
                      "id": "lvlTitle"
                    },
                    [
                      "第 1 关 / 30"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "nav-btn",
                      "id": "nextBtn",
                      "title": "下一关"
                    },
                    [
                      "›"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "lvl-stats"
                },
                [
                  [
                    "span",
                    {
                      "class": "goal-pill",
                      "id": "goalPill"
                    },
                    [
                      "📦 0 / 0"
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
                          "id": "stepVal"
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
                      "推箱",
                      [
                        "b",
                        {
                          "id": "pushVal"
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
                      "最佳",
                      [
                        "b",
                        {
                          "id": "bestVal"
                        },
                        [
                          "-"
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
              "class": "board-shell"
            },
            [
              [
                "canvas",
                {
                  "id": "sokoCanvas"
                },
                []
              ],
              [
                "div",
                {
                  "class": "clear-mask",
                  "id": "clearMask"
                },
                [
                  [
                    "div",
                    {
                      "class": "clear-title"
                    },
                    [
                      "🎉 过关成功！"
                    ]
                  ],
                  [
                    "div",
                    {
                      "class": "clear-sub",
                      "id": "clearSub"
                    },
                    [
                      "本关用步 12 步"
                    ]
                  ],
                  [
                    "div",
                    {
                      "style": "display:flex;gap:10px;margin-top:6px;"
                    },
                    [
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "btn primary",
                          "id": "nextClearBtn",
                          "style": "padding:0 22px;"
                        },
                        [
                          "下一关 → (Enter)"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "btn",
                          "id": "replayClearBtn",
                          "style": "background:rgba(255,255,255,0.16);color:#fff;border-color:rgba(255,255,255,0.3);"
                        },
                        [
                          "重玩本关"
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
              "class": "dpad-wrap"
            },
            [
              [
                "div",
                {},
                []
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "d-btn",
                  "data-dir": "0,-1"
                },
                [
                  "▲"
                ]
              ],
              [
                "div",
                {},
                []
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "d-btn",
                  "data-dir": "-1,0"
                },
                [
                  "◀"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "d-btn",
                  "data-dir": "0,1"
                },
                [
                  "▼"
                ]
              ],
              [
                "button",
                {
                  "type": "button",
                  "class": "d-btn",
                  "data-dir": "1,0"
                },
                [
                  "▶"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "aside",
        {
          "class": "side-col"
        },
        [
          [
            "section",
            {
              "class": "card"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "操作控制"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "sub",
                      "id": "progressTxt"
                    },
                    [
                      "已通关 0 / 30"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "act-grid"
                },
                [
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
                      "id": "undoBtn",
                      "disabled": ""
                    },
                    [
                      "↶ 撤回 (Z)"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn",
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
                      "class": "btn",
                      "id": "resetBtn"
                    },
                    [
                      "↻ 重玩本关 (R)"
                    ]
                  ],
                  [
                    "button",
                    {
                      "type": "button",
                      "class": "btn primary",
                      "id": "jumpNextBtn"
                    },
                    [
                      "跳过下一关"
                    ]
                  ]
                ]
              ]
            ]
          ],
          [
            "section",
            {
              "class": "card"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "精选 30 关"
                    ]
                  ],
                  [
                    "span",
                    {
                      "class": "sub"
                    },
                    [
                      "绿色 ✓ 为已通关"
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "lvl-grid",
                  "id": "lvlGrid"
                },
                []
              ]
            ]
          ],
          [
            "section",
            {
              "class": "card"
            },
            [
              [
                "div",
                {
                  "class": "card-title"
                },
                [
                  [
                    "span",
                    {},
                    [
                      "玩法技巧"
                    ]
                  ]
                ]
              ],
              [
                "p",
                {
                  "class": "tip-text"
                },
                [
                  " • ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "WASD"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "方向键"
                    ]
                  ],
                  " 移动，或直接",
                  [
                    "b",
                    {},
                    [
                      "点击空地自动寻路"
                    ]
                  ],
                  "、滑动屏幕。",
                  [
                    "br",
                    {},
                    []
                  ],
                  " • 支持",
                  [
                    "b",
                    {},
                    [
                      "无限撤回"
                    ]
                  ],
                  "（",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Z"
                    ]
                  ],
                  " / ",
                  [
                    "span",
                    {
                      "class": "kbd"
                    },
                    [
                      "Backspace"
                    ]
                  ],
                  "），推入死角会自动提醒。",
                  [
                    "br",
                    {},
                    []
                  ],
                  " • 把所有木箱推到金色光点上即可过关！ "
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
      "class": "toast",
      "id": "toast"
    },
    []
  ]
]
