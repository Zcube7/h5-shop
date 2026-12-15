// 正式店铺的联系方式、游戏 ID 和组队码有独立权限，不能再由可导出的自定义字段重复收集。
export function realFormField(field) {
  const label = (field?.label || '').normalize('NFKC').replace(/[\s/、_-]/g, '')
  return !!label && !/账[户号]|帐[户号]|密[码碼]|口令|昵称|微信|QQ|联系|组队码|队伍码|游戏(?:内)?ID|^ID$|password|account|teamcode|gameid|wechat|contact/i.test(label)
}
