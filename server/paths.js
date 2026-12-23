'use strict';

const path = require('node:path');

// 多代理 / 多实例隔离入口：
// 设置 CLUSTER_DATA_DIR 后，DB、主密钥、会话密钥、管理员密码、图片缓存全部落在该目录，
// 互不污染。生产实例不设置此变量，使用项目根目录下的 data/。
const DATA_DIR = process.env.CLUSTER_DATA_DIR
  ? path.resolve(process.env.CLUSTER_DATA_DIR)
  : path.join(__dirname, '..', 'data');

module.exports = { DATA_DIR };
