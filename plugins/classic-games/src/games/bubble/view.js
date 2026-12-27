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
                  "class": "top-btn on",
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
                  "class": "top-btn",
                  "id": "restartBtn"
                },
                [
                  "↻ 重来"
                ]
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
      "class": "stage-wrap"
    },
    [
      [
        "div",
        {
          "class": "hud-bar"
        },
        [
          [
            "div",
            {
              "class": "hud-item"
            },
            [
              [
                "span",
                {},
                [
                  "得分"
                ]
              ],
              [
                "strong",
                {
                  "id": "scoreEl"
                },
                [
                  "0"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "hud-item hi"
            },
            [
              [
                "span",
                {},
                [
                  "最高"
                ]
              ],
              [
                "strong",
                {
                  "id": "hiEl"
                },
                [
                  "0"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "hud-item lv"
            },
            [
              [
                "span",
                {},
                [
                  "关卡"
                ]
              ],
              [
                "strong",
                {
                  "id": "levelEl"
                },
                [
                  "第 1 关"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "hud-item"
            },
            [
              [
                "span",
                {},
                [
                  "压顶倒数"
                ]
              ],
              [
                "strong",
                {
                  "id": "dropEl",
                  "style": "color:#fde047;"
                },
                [
                  "6"
                ]
              ]
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "cabinet"
        },
        [
          [
            "div",
            {
              "class": "canvas-box"
            },
            [
              [
                "canvas",
                {
                  "id": "gameCanvas",
                  "width": "480",
                  "height": "640"
                },
                []
              ],
              [
                "div",
                {
                  "class": "overlay show",
                  "id": "startOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel"
                    },
                    [
                      [
                        "h2",
                        {},
                        [
                          "🫧 经典泡泡龙"
                        ]
                      ],
                      [
                        "p",
                        {},
                        [
                          "瞄准墙壁反弹，凑齐 ",
                          [
                            "b",
                            {},
                            [
                              "3 个及以上同色泡泡"
                            ]
                          ],
                          " 即可消除！",
                          [
                            "br",
                            {},
                            []
                          ],
                          "切断顶部连接可触发 ",
                          [
                            "b",
                            {},
                            [
                              "悬空泡泡连锁掉落清空"
                            ]
                          ],
                          "，还有稀有的 🌈 彩虹万能泡泡！"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "primary-btn",
                          "id": "startBtn"
                        },
                        [
                          "▶ 开始游戏"
                        ]
                      ]
                    ]
                  ]
                ]
              ],
              [
                "div",
                {
                  "class": "overlay",
                  "id": "overOverlay"
                },
                [
                  [
                    "div",
                    {
                      "class": "panel"
                    },
                    [
                      [
                        "h2",
                        {
                          "id": "overTitle"
                        },
                        [
                          "泡泡触底啦！"
                        ]
                      ],
                      [
                        "p",
                        {
                          "id": "overDesc"
                        },
                        [
                          "本局得分 0"
                        ]
                      ],
                      [
                        "button",
                        {
                          "type": "button",
                          "class": "primary-btn",
                          "id": "retryBtn"
                        },
                        [
                          "↻ 再来一局"
                        ]
                      ]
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
          "class": "actions-row"
        },
        [
          [
            "span",
            {
              "class": "hint-desktop"
            },
            [
              "鼠标瞄准点击发射 · 右键或 ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "C"
                ]
              ],
              " 切换泡泡 · ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "←"
                ]
              ],
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "→"
                ]
              ],
              " 微调 ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "Space"
                ]
              ],
              " 发射"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "swap-btn",
              "id": "swapBtn"
            },
            [
              "🔄 交换当前/下个泡泡"
            ]
          ]
        ]
      ]
    ]
  ]
]
