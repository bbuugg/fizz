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
                  "height": "680"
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
                          "⚡ RAIDEN 雷电"
                        ]
                      ],
                      [
                        "p",
                        {},
                        [
                          "经典街机纵版射击 8 大主题关卡 · 8 位巨型多阶段 Boss · 满屏粒子特效与全屏核爆！"
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "wep-grid"
                        },
                        [
                          [
                            "div",
                            {
                              "class": "wep-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#f87171;"
                                },
                                [
                                  "🔴 红 · 火山散射"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "最高 7 管扇形火幕"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "wep-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#38bdf8;"
                                },
                                [
                                  "🔵 蓝 · 离子激光"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "高能穿透光束秒 Boss"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "wep-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#c084fc;"
                                },
                                [
                                  "🟣 紫 · 等离子闪电"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "自动弯曲锁定电弧"
                                ]
                              ]
                            ]
                          ],
                          [
                            "div",
                            {
                              "class": "wep-card"
                            },
                            [
                              [
                                "strong",
                                {
                                  "style": "color:#fde047;"
                                },
                                [
                                  "🚀 导弹 & 💣 核爆"
                                ]
                              ],
                              [
                                "span",
                                {},
                                [
                                  "追踪/核弹 + 清屏冲击波"
                                ]
                              ]
                            ]
                          ]
                        ]
                      ],
                      [
                        "div",
                        {
                          "class": "stage-pick"
                        },
                        [
                          [
                            "label",
                            {
                              "for": "startStageSel"
                            },
                            [
                              "出击关卡："
                            ]
                          ],
                          [
                            "select",
                            {
                              "id": "startStageSel"
                            },
                            [
                              [
                                "option",
                                {
                                  "value": "0"
                                },
                                [
                                  "第 1 关 · 碧空海港"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "1"
                                },
                                [
                                  "第 2 关 · 钢铁要塞"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "2"
                                },
                                [
                                  "第 3 关 · 沙漠峡谷"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "3"
                                },
                                [
                                  "第 4 关 · 暗夜雷云"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "4"
                                },
                                [
                                  "第 5 关 · 熔岩火山"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "5"
                                },
                                [
                                  "第 6 关 · 冰霜极地"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "6"
                                },
                                [
                                  "第 7 关 · 近地轨道"
                                ]
                              ],
                              [
                                "option",
                                {
                                  "value": "7"
                                },
                                [
                                  "第 8 关 · 终极母星"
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
                          "🚀 紧急升空"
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
                          "MISSION OVER"
                        ]
                      ],
                      [
                        "p",
                        {
                          "id": "overDesc"
                        },
                        [
                          "战机坠毁"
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
                          "↻ 再次出击"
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
          "class": "bottom-bar"
        },
        [
          [
            "span",
            {
              "class": "key-hint"
            },
            [
              "鼠标 / 触屏拖动 或 ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "WASD"
                ]
              ],
              "/",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "方向键"
                ]
              ],
              " 操控 · ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "Space"
                ]
              ],
              "/",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "右键"
                ]
              ],
              " 核爆 · ",
              [
                "span",
                {
                  "class": "kbd"
                },
                [
                  "P"
                ]
              ],
              " 暂停"
            ]
          ],
          [
            "button",
            {
              "type": "button",
              "class": "bomb-btn",
              "id": "bombBtn"
            },
            [
              "💣 释放核爆 (",
              [
                "span",
                {
                  "id": "bombCntEl"
                },
                [
                  "3"
                ]
              ],
              ")"
            ]
          ]
        ]
      ]
    ]
  ]
]
