import {Controller,Get,Query,Req,UseGuards} from '@nestjs/common';
import {RouteConfig} from '@nestjs/platform-fastify';
import {orderDeadlineQuerySchema} from '@tirek/contracts';
import {AuthRequest,SessionGuard} from '../../auth/session.guard';
import {OrderDeadlinesService} from './order-deadlines.service';
@Controller('orders/deadlines')
@UseGuards(SessionGuard)
export class OrderDeadlinesController {
 constructor(private readonly service:OrderDeadlinesService){}
 @Get()
 @RouteConfig({rateLimit:{max:60,timeWindow:'1 minute'}})
 list(@Req() req:AuthRequest,@Query() query:unknown){return this.service.list(req.user.organizationId,orderDeadlineQuerySchema.parse(query));}
}
