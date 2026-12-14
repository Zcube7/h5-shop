// 仅供演示商城一键试填，按商品配置的顺序生成，无需真实游戏账户或联系方式。
export function demoFormValues(defs) {
  const examples = {
    游戏区服: 'PC 国服',
    游戏昵称: '演示玩家',
    当前段位: '钻石',
    想学的内容: '团队协作和对局复盘',
    游戏账号: 'demo_player',
    游戏密码: 'demo_only',
    'QQ / 微信': '微信 demo_player',
    '游戏 UID': '100000001',
  }
  return (defs || []).map((f) => (Object.hasOwn(examples, f.label) ? examples[f.label] : f.required ? '演示' : ''))
}
