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
                  "id": "pauseBtn"
                },
                [
                  "⏸ 暂停"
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
              "class": "hud-item"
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
              "class": "hud-item"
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
                  "1"
                ]
              ]
            ]
          ],
          [
            "div",
            {
              "class": "hud-item lives"
            },
            [
              [
                "span",
                {},
                [
                  "生命"
                ]
              ],
              [
                "strong",
                {
                  "id": "livesEl"
                },
                [
                  "🟡🟡🟡"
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
                  "width": "560",
                  "height": "620"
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
                          "🟡 PAC-MAN"
                        ]
                      ],
                      [
                        "p",
                        {},
                        [
                          "1980 街机经典 1:1 复刻 · 吃下四角 ",
                          [
                            "b",
                            {},
                            [
                              "能量豆"
                            ]
                          ],
                          " 可反杀幽灵连击得分！"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "ghost-list"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "g-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#ef4444;"
                                },
                                [
                                  "👻 红影 Blinky"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "紧咬追击型"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "g-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#f472b6;"
                                },
                                [
                                  "👻 粉影 Pinky"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "前方 4 格伏击型"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "g-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#22d3ee;"
                                },
                                [
                                  "👻 青影 Inky"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "巡逻双人包抄型"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "g-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#fb923c;"
                                },
                                [
                                  "👻 橙影 Clyde"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "近距撤退随机型"
                                ]
                              ]
                            ]
                          ]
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
                          "▶ 开始吃豆"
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
                      "class": "panel",
                      "style": "max-width:380px;"
                    },
                    [
                      [
                        "h2",
                        {
                          "id": "overTitle"
                        },
                        [
                          "GAME OVER"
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
          "class": "dpad"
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
              "data-dir": "up"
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
              "data-dir": "left"
            },
            [
              "◀"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "down"
            },
            [
              "▼"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "data-dir": "right"
            },
            [
              "▶"
            ]
          ]
        ]
      ],
      [
        "div",
        {
          "class": "key-bar"
        },
        [
          " 方向键 ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "↑"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "↓"
            ]
          ],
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
          " 或 ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "W"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "A"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "S"
            ]
          ],
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "D"
            ]
          ],
          " 移动 · ",
          [
            "span",
            {
              "class": "kbd"
            },
            [
              "P"
            ]
          ],
          " 暂停 · 手机支持滑动或方向键 "
        ]
      ]
    ]
  ]
]
