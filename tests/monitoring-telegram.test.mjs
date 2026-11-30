import {test} from 'node:test';
import assert from 'node:assert/strict';
import {recipientName,botToken,verifiedRecipient} from '../scripts/monitoring-telegram.mjs';
test('monitoring setup requires an explicit bounded Telegram username',()=>{
 assert.equal(recipientName('@AdminUser'),'AdminUser');for(const value of ['',null,'all','foo\nbar','<script>','x'.repeat(33)])assert.throws(()=>recipientName(value));
});
test('monitoring delivery requires the existing enabled Docker bot without returning credentials in errors',()=>{
 const token='12345'+':'+'x'.repeat(30);assert.equal(botToken('TIREK_DOCKER_TELEGRAM_DELIVERY=telegram\nTIREK_DOCKER_TELEGRAM_BOT_TOKEN='+token),token);
 for(const text of ['','TIREK_DOCKER_TELEGRAM_DELIVERY=disabled','TIREK_DOCKER_TELEGRAM_DELIVERY=telegram\nTIREK_DOCKER_TELEGRAM_BOT_TOKEN=private-value'])assert.throws(()=>botToken(text),error=>!error.message.includes('private-value'));
});
test('only one existing private recipient with a current matching username can receive platform alerts',()=>{
 const links=[{telegramUserId:'12345'}],chat={id:12345,type:'private',username:'AdminUser'};assert.equal(verifiedRecipient(links,chat,'adminuser'),'12345');
 for(const [rows,value] of [[[],chat],[[...links,...links],chat],[links,{...chat,type:'supergroup'}],[links,{...chat,id:54321}],[links,{...chat,username:'OtherUser'}],[[{telegramUserId:'-12345'}],{...chat,id:-12345}]])assert.throws(()=>verifiedRecipient(rows,value,'AdminUser'));
});
