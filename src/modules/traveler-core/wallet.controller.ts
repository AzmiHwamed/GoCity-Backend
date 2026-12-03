import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseIntPipe, Post } from '@nestjs/common';
import { IsString, MaxLength } from 'class-validator';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiProperty, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ResponseTitle } from '../../common/response/api-response';
import { CurrentUser } from '../auth/decorators';
import { TravelerCoreWalletService } from './traveler-core-wallet.service';
import { TokenPurchasesService } from './token-purchases.service';

export class StartTokenPurchaseDto {
  @ApiProperty({ description: 'Package id from GET /wallet/packages' }) @IsString() @MaxLength(64) packageId: string;
}

@ApiTags('Wallet')
@ApiBearerAuth()
@Controller('wallet')
export class WalletController {
  constructor(private readonly wallet: TravelerCoreWalletService, private readonly purchases: TokenPurchasesService) {}

  @Get('me')
  @ApiOperation({
    summary: 'My shared Traveler token balance',
    description: 'Tokens are shared with SmartTravel through TravelerCore. `prices.tripPlan` is the cost of one AI programme. `linked` is false until the account is connected to a Traveler account.',
  })
  @ApiOkResponse({ schema: { example: { enabled: true, linked: true, availableTokens: 30, prices: { tripPlan: 8 } } } })
  @ResponseTitle('Wallet fetched')
  me(@CurrentUser('id') userId: number) {
    return this.wallet.summary(userId);
  }

  @Get('packages')
  @ApiOperation({ summary: 'Token packages for sale (same as SmartTravel), priced in the currency GoCity charges' })
  @ResponseTitle('Token packages fetched')
  packages(@CurrentUser('id') userId: number) {
    return this.purchases.packages(userId);
  }

  @Post('purchases')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Buy a token package', description: 'Returns `checkoutUrl` (Moyasar hosted page). After paying, the traveler returns to /tokens?purchase=<id>; call verify there. Tokens go to the shared Traveler wallet.' })
  @ApiResponse({ status: 402, description: 'No Traveler account connected yet' })
  @ResponseTitle('Checkout created')
  startPurchase(@CurrentUser('id') userId: number, @Body() dto: StartTokenPurchaseDto) {
    return this.purchases.start(userId, dto.packageId);
  }

  @Post('purchases/:id/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Check a purchase with Moyasar and credit the tokens once it is paid' })
  @ResponseTitle('Purchase checked')
  verifyPurchase(@CurrentUser('id') userId: number, @Param('id', ParseIntPipe) id: number) {
    return this.purchases.verify(id, userId);
  }

  @Get('purchases')
  @ApiOperation({ summary: 'My latest token purchases in GoCity' })
  @ResponseTitle('Purchases fetched')
  history(@CurrentUser('id') userId: number) {
    return this.purchases.history(userId);
  }
}
